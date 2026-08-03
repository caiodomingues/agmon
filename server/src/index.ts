import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { execFile } from 'node:child_process';
import { promises as fs, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import { WebSocketServer, WebSocket } from 'ws';
import { ProcessPoller } from './poller.js';
import { ProcessTree } from './tree.js';
import { LogWatcher } from './logs.js';
import { SessionRegistry } from './events.js';
import type {
  AgmonConfig,
  ClientMsg,
  HistorySession,
  ProcessNode,
  ServerMsg,
} from './types.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HISTORY_WINDOW_MS = 24 * 60 * 60 * 1000;
const HISTORY_MAX = 500;
const LOG_ID_RE = /^[A-Za-z0-9._-]+$/;
const EVENT_BODY_MAX = 256 * 1024;
/** Read by hooks/lib.mjs, which tolerates roughly three missed refreshes. */
const HEARTBEAT_INTERVAL_MS = 15_000;
const WS_MAX_PAYLOAD = 1024 * 1024;
const WS_MAX_CLIENTS = 32;
/** Must match `server.port` in web/vite.config.ts, which pins it with strictPort. */
const VITE_DEV_PORT = 5173;

async function main(): Promise<void> {
  const config = JSON.parse(
    await fs.readFile(path.join(ROOT, 'config', 'harnesses.json'), 'utf8'),
  ) as AgmonConfig;

  const logsDir = path.resolve(ROOT, config.logsDir);
  await fs.mkdir(logsDir, { recursive: true });

  const dataDir = path.join(ROOT, 'data');
  const historyFile = path.join(dataDir, 'history.jsonl');
  await fs.mkdir(dataDir, { recursive: true });
  const history = await readHistory(historyFile);

  const tree = new ProcessTree(config);
  const sessions = new SessionRegistry();
  const clients = new Set<WebSocket>();
  let liveNodes: ProcessNode[] = [];

  const broadcast = (msg: ServerMsg): void => {
    const data = JSON.stringify(msg);
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    }
  };

  const logWatcher = new LogWatcher(logsDir, (logId, harness, lines) => {
    broadcast({ type: 'log', logId, harness, lines });
  });
  logWatcher.start();

  const poller = new ProcessPoller(config.pollIntervalMs, (procs) => {
    const { nodes, justEnded } = tree.update(
      procs,
      logWatcher.getBindings(),
      logWatcher.getRates(),
    );
    sessions.resolvePids(nodes);
    sessions.attach(nodes);
    liveNodes = nodes;
    if (justEnded.length > 0) {
      const sessions = justEnded.map(toSession);
      history.push(...sessions);
      if (history.length > HISTORY_MAX * 2) history.splice(0, history.length - HISTORY_MAX);
      void fs
        .appendFile(historyFile, sessions.map((s) => `${JSON.stringify(s)}\n`).join(''), 'utf8')
        .catch((err: Error) => console.error('[agmon] history not persisted:', err.message));
    }
    broadcast({ type: 'snapshot', now: new Date().toISOString(), processes: nodes });
  });
  poller.start();

  const allowedOrigins = new Set([
    `http://localhost:${config.serverPort}`,
    `http://127.0.0.1:${config.serverPort}`,
    // Vite dev server: its proxy forwards the browser's Origin verbatim.
    `http://localhost:${VITE_DEV_PORT}`,
    `http://127.0.0.1:${VITE_DEV_PORT}`,
  ]);
  const allowedHosts = new Set([
    `localhost:${config.serverPort}`,
    `127.0.0.1:${config.serverPort}`,
    `[::1]:${config.serverPort}`,
    // The Vite proxy forwards the browser's Host unchanged.
    `localhost:${VITE_DEV_PORT}`,
    `127.0.0.1:${VITE_DEV_PORT}`,
  ]);

  /**
   * The loopback bind alone does not keep other origins out: a page on any
   * site can open ws://127.0.0.1 (WebSocket ignores the same-origin policy),
   * and DNS rebinding turns a hostile hostname into a same-origin fetch.
   */
  const originAllowed = (origin: string | undefined): boolean =>
    origin === undefined || allowedOrigins.has(origin);
  const hostAllowed = (host: string | undefined): boolean =>
    host !== undefined && allowedHosts.has(host.toLowerCase());

  const webDist = path.join(ROOT, 'web', 'dist');
  const httpServer = createServer(async (req, res) => {
    try {
      if (!hostAllowed(req.headers.host) || !originAllowed(req.headers.origin)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
          .end('agmon: request rejected (unexpected Host or Origin).');
        return;
      }
      const urlPath = (req.url ?? '/').split('?')[0];
      if (urlPath === '/api/events') {
        if (req.method !== 'POST') {
          res.writeHead(405, { Allow: 'POST' }).end();
          return;
        }
        // Requiring a non-simple Content-Type forces a CORS preflight, which
        // no cross-site page can satisfy against this server. Only browsers are
        // held to it: they always send Origin on POST, hook clients never do and
        // their Content-Type is not under this project's control.
        if (req.headers.origin !== undefined && !isJsonContentType(req.headers['content-type'])) {
          res.writeHead(415, { 'Content-Type': 'text/plain; charset=utf-8' })
            .end('agmon: /api/events requires Content-Type: application/json.');
          return;
        }
        const raw = await readBody(req, EVENT_BODY_MAX);
        // Hooks must never be blocked by a rejected payload.
        res.writeHead(202, { 'Content-Type': 'application/json' }).end('{"ok":true}');
        if (raw === null) return;
        let payload: unknown;
        try {
          payload = JSON.parse(raw);
        } catch {
          return;
        }
        const result = sessions.ingest(payload);
        if (result?.event) {
          broadcast({
            type: 'event',
            sessionId: result.sessionId,
            pid: sessions.pidFor(result.sessionId),
            event: result.event,
          });
        }
        return;
      }
      const exportMatch = /^\/api\/export\/(.+)$/.exec(urlPath);
      if (exportMatch) {
        await handleExport(
          decodeURIComponent(exportMatch[1]),
          logsDir,
          () => [...history, ...liveNodes.map(toSession)],
          res,
        );
        return;
      }
      const rel = urlPath === '/' ? 'index.html' : urlPath.slice(1);
      const filePath = path.resolve(webDist, path.normalize(rel));
      // A string prefix test would also accept siblings such as web/dist-old.
      const within = path.relative(webDist, filePath);
      if (within !== '' && (within.startsWith('..') || path.isAbsolute(within))) {
        res.writeHead(403).end();
        return;
      }
      const body = await fs.readFile(filePath);
      res.writeHead(200, { 'Content-Type': contentType(filePath) }).end(body);
    } catch {
      if (res.headersSent) {
        res.end();
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' })
        .end('agmon: frontend not built. Use "npm run dev" or run "npm run build" first.');
    }
  });

  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: WS_MAX_PAYLOAD,
    verifyClient: (info: { origin: string; req: IncomingMessage }) =>
      originAllowed(info.origin || undefined) && hostAllowed(info.req.headers.host),
  });
  wss.on('connection', (ws) => {
    if (clients.size >= WS_MAX_CLIENTS) {
      // Closed before the initial hello/logtail/history/eventlog burst.
      ws.close(1013, 'agmon: too many connections');
      return;
    }
    clients.add(ws);
    ws.on('close', () => clients.delete(ws));
    // Protocol errors (an over-maxPayload frame among them) emit 'error' on the
    // socket; without a listener Node turns that into an uncaught exception.
    ws.on('error', () => clients.delete(ws));
    ws.send(JSON.stringify({
      type: 'hello',
      config: { harnesses: config.harnesses, retainEndedMs: config.retainEndedMs },
    } satisfies ServerMsg));
    for (const tail of logWatcher.getTails()) {
      ws.send(JSON.stringify({ type: 'logtail', ...tail } satisfies ServerMsg));
    }
    ws.send(JSON.stringify({ type: 'history', sessions: recentHistory(history) } satisfies ServerMsg));
    ws.send(JSON.stringify({ type: 'eventlog', sessions: sessions.eventLog() } satisfies ServerMsg));

    ws.on('message', (raw) => {
      const msg = parseClientMsg(raw.toString());
      if (!msg) return;
      const reply = (
        ok: boolean,
        code: string,
        message: string,
        params?: Record<string, string | number>,
      ): void => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({ type: 'ack', action: msg.type, ok, code, params, message } satisfies ServerMsg),
          );
        }
      };
      if (msg.type === 'kill') {
        const target = liveNodes.find((n) => n.pid === msg.pid && n.endedAt === null);
        if (!target) {
          reply(
            false,
            'kill.notFound',
            `PID ${msg.pid} does not match any tracked live process.`,
            { pid: msg.pid },
          );
          return;
        }
        const killed = (): void =>
          reply(
            true,
            'kill.done',
            `Process ${target.harnessId} (PID ${msg.pid}) terminated.`,
            { harness: target.harnessId, pid: msg.pid },
          );
        const killFailed = (error: string): void =>
          reply(false, 'kill.failed', `Failed to terminate PID ${msg.pid}: ${error}`, {
            pid: msg.pid,
            error,
          });
        if (process.platform === 'win32') {
          execFile('taskkill', ['/PID', String(msg.pid), '/T', '/F'], { windowsHide: true }, (err) => {
            if (err) killFailed(err.message);
            else killed();
          });
          return;
        }
        // No `taskkill /T` equivalent: tracked descendants are killed one by
        // one, and some may already be gone with the parent.
        try {
          process.kill(msg.pid, 'SIGKILL');
        } catch (err) {
          killFailed((err as Error).message);
          return;
        }
        for (const child of target.children) {
          try {
            process.kill(child.pid, 'SIGKILL');
          } catch {
            /* already gone */
          }
        }
        killed();
        return;
      }
      void (async (): Promise<void> => {
        const logPath = msg.logId ? await resolveLogPath(msg.logId, logWatcher, logsDir) : null;
        const { command, args, selected } = openLogDirCommand(logPath, logsDir);
        // File managers (explorer.exe in particular) exit non-zero on success.
        execFile(command, args, { windowsHide: true }, () => {
          if (selected) reply(true, 'openLogDir.selected', 'Log file revealed in the file manager.');
          else reply(true, 'openLogDir.opened', 'Logs folder opened.');
        });
      })();
    });
  });

  // Loopback only: /api/events accepts unauthenticated writes.
  httpServer.listen(config.serverPort, '127.0.0.1', () => {
    console.log(`[agmon] backend at http://localhost:${config.serverPort} (ws at /ws)`);
    console.log(`[agmon] wrapper logs at ${logsDir}`);
    startHeartbeat(path.join(dataDir, 'server.json'), config.serverPort);
  });
}

/**
 * Publishes "the dashboard is up on this port" for the Claude Code hooks, which
 * run in short-lived processes with no other way to find out. The file is
 * refreshed rather than written once so that a kill -9 leaves it stale instead
 * of pointing the hooks at a port nobody is listening on.
 */
function startHeartbeat(file: string, port: number): void {
  const beat = async (): Promise<void> => {
    try {
      await fs.writeFile(
        file,
        JSON.stringify({ pid: process.pid, port, updatedAt: Date.now() }),
        'utf8',
      );
    } catch {
      // Hooks fall back to doing nothing, which is the safe direction.
    }
  };
  const clear = (): void => {
    try {
      unlinkSync(file);
    } catch {
      /* already gone */
    }
  };
  void beat();
  setInterval(() => void beat(), HEARTBEAT_INTERVAL_MS).unref();
  process.once('exit', clear);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      clear();
      process.exit(0);
    });
  }
}

function openLogDirCommand(
  logPath: string | null,
  logsDir: string,
): { command: string; args: string[]; selected: boolean } {
  if (process.platform === 'win32') {
    // explorer.exe requires '/select,' glued to the path as a single argument.
    return logPath
      ? { command: 'explorer.exe', args: [`/select,${logPath}`], selected: true }
      : { command: 'explorer.exe', args: [logsDir], selected: false };
  }
  if (process.platform === 'darwin') {
    return logPath
      ? { command: 'open', args: ['-R', logPath], selected: true }
      : { command: 'open', args: [logsDir], selected: false };
  }
  // xdg-open cannot select a file, only open the folder.
  return { command: 'xdg-open', args: [logsDir], selected: false };
}

async function resolveLogPath(
  logId: string,
  logWatcher: LogWatcher,
  logsDir: string,
): Promise<string | null> {
  const active = logWatcher.getLogPath(logId);
  if (active) return active;
  if (!LOG_ID_RE.test(logId)) return null;
  const archived = path.join(logsDir, `${logId}.log`);
  return (await exists(archived)) ? archived : null;
}

async function handleExport(
  logId: string,
  logsDir: string,
  sessions: () => HistorySession[],
  res: ServerResponse,
): Promise<void> {
  if (!LOG_ID_RE.test(logId)) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end('agmon: invalid logId.');
    return;
  }
  const logPath = path.join(logsDir, `${logId}.log`);
  const metaPath = path.join(logsDir, `${logId}.meta.json`);
  const hasLog = await exists(logPath);
  const hasMeta = await exists(metaPath);
  if (!hasLog && !hasMeta) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end(`agmon: no log or meta found for "${logId}".`);
    return;
  }
  const zip = new AdmZip();
  if (hasLog) zip.addLocalFile(logPath);
  if (hasMeta) zip.addLocalFile(metaPath);
  const session = sessions().find((s) => s.logId === logId);
  if (session) {
    zip.addFile('session.json', Buffer.from(`${JSON.stringify(session, null, 2)}\n`, 'utf8'));
  }
  const body = zip.toBuffer();
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="agmon-${logId}.zip"`,
    'Content-Length': body.length,
  }).end(body);
}

function isJsonContentType(value: string | undefined): boolean {
  if (value === undefined) return false;
  return value.split(';')[0].trim().toLowerCase() === 'application/json';
}

/** Resolves null on overflow, transport error or empty body. */
function readBody(req: IncomingMessage, max: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (value: string | null): void => {
      if (done) return;
      done = true;
      resolve(value);
    };
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) {
        finish(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => finish(chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : null));
    req.on('error', () => finish(null));
    req.on('aborted', () => finish(null));
  });
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

function toSession(node: ProcessNode): HistorySession {
  return {
    key: node.key,
    pid: node.pid,
    harnessId: node.harnessId,
    cmd: node.cmd,
    startedAt: node.startedAt ?? node.endedAt ?? new Date().toISOString(),
    endedAt: node.endedAt ?? new Date().toISOString(),
    cwd: node.cwd,
    logId: node.logId,
  };
}

async function readHistory(file: string): Promise<HistorySession[]> {
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch {
    return [];
  }
  const sessions: HistorySession[] = [];
  let dropped = false;
  const cutoff = Date.now() - HISTORY_WINDOW_MS;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as HistorySession;
      if (typeof parsed.key !== 'string' || typeof parsed.endedAt !== 'string') {
        dropped = true;
        continue;
      }
      const at = Date.parse(parsed.endedAt);
      if (!Number.isFinite(at) || at < cutoff) {
        dropped = true;
        continue;
      }
      sessions.push({ ...parsed, logId: typeof parsed.logId === 'string' ? parsed.logId : null });
    } catch {
      // Line truncated by a shutdown mid-write.
      dropped = true;
    }
  }
  const kept = sessions.slice(-HISTORY_MAX);
  // The file is append-only during a run, so boot is the only chance to compact
  // it; without this it grows for the lifetime of the install.
  if (dropped || kept.length !== sessions.length) {
    await fs
      .writeFile(file, kept.map((s) => `${JSON.stringify(s)}\n`).join(''), 'utf8')
      .catch((err: Error) => console.error('[agmon] history not compacted:', err.message));
  }
  return kept;
}

function recentHistory(sessions: HistorySession[]): HistorySession[] {
  const cutoff = Date.now() - HISTORY_WINDOW_MS;
  return sessions
    .filter((s) => {
      const at = Date.parse(s.endedAt);
      return Number.isFinite(at) && at >= cutoff;
    })
    .slice(-HISTORY_MAX);
}

function parseClientMsg(text: string): ClientMsg | null {
  try {
    const msg = JSON.parse(text) as ClientMsg;
    if (msg && msg.type === 'kill' && typeof msg.pid === 'number') return msg;
    if (msg && msg.type === 'openLogDir') {
      return { type: 'openLogDir', logId: typeof msg.logId === 'string' ? msg.logId : undefined };
    }
    return null;
  } catch {
    return null;
  }
}

function contentType(filePath: string): string {
  switch (path.extname(filePath)) {
    case '.html': return 'text/html; charset=utf-8';
    case '.js': return 'text/javascript';
    case '.css': return 'text/css';
    case '.svg': return 'image/svg+xml';
    case '.json': return 'application/json';
    default: return 'application/octet-stream';
  }
}

main().catch((err) => {
  console.error('[agmon] fatal error:', err);
  process.exit(1);
});
