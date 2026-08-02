import { createServer, type ServerResponse } from 'node:http';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import { WebSocketServer, WebSocket } from 'ws';
import { ProcessPoller } from './poller.js';
import { ProcessTree } from './tree.js';
import { LogWatcher } from './logs.js';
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
    liveNodes = nodes;
    if (justEnded.length > 0) {
      const sessions = justEnded.map(toSession);
      history.push(...sessions);
      void fs
        .appendFile(historyFile, sessions.map((s) => `${JSON.stringify(s)}\n`).join(''), 'utf8')
        .catch((err: Error) => console.error('[agmon] histórico não gravado:', err.message));
    }
    broadcast({ type: 'snapshot', now: new Date().toISOString(), processes: nodes });
  });
  poller.start();

  const webDist = path.join(ROOT, 'web', 'dist');
  const httpServer = createServer(async (req, res) => {
    // Static hosting of the built frontend (production mode). In dev, Vite
    // serves the frontend and proxies /ws here.
    try {
      const urlPath = (req.url ?? '/').split('?')[0];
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
      const filePath = path.join(webDist, path.normalize(rel));
      if (!filePath.startsWith(webDist)) {
        res.writeHead(403).end();
        return;
      }
      const body = await fs.readFile(filePath);
      res.writeHead(200, { 'Content-Type': contentType(filePath) }).end(body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
        .end('agmon: frontend não buildado. Use "npm run dev" ou rode "npm run build" antes.');
    }
  });

  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.on('close', () => clients.delete(ws));
    ws.send(JSON.stringify({
      type: 'hello',
      config: { harnesses: config.harnesses, retainEndedMs: config.retainEndedMs },
    } satisfies ServerMsg));
    for (const tail of logWatcher.getTails()) {
      ws.send(JSON.stringify({ type: 'logtail', ...tail } satisfies ServerMsg));
    }
    ws.send(JSON.stringify({ type: 'history', sessions: recentHistory(history) } satisfies ServerMsg));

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
        // Sem equivalente a taskkill /T: os descendentes rastreados são mortos
        // um a um, e um deles pode já ter saído sozinho.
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
            // Já saiu junto com o pai.
          }
        }
        killed();
        return;
      }
      void (async (): Promise<void> => {
        const logPath = msg.logId ? await resolveLogPath(msg.logId, logWatcher, logsDir) : null;
        const { command, args, selected } = openLogDirCommand(logPath, logsDir);
        // Os file managers saem com código != 0 mesmo em sucesso.
        execFile(command, args, { windowsHide: true }, () => {
          if (selected) reply(true, 'openLogDir.selected', 'Log file revealed in the file manager.');
          else reply(true, 'openLogDir.opened', 'Logs folder opened.');
        });
      })();
    });
  });

  httpServer.listen(config.serverPort, () => {
    console.log(`[agmon] backend at http://localhost:${config.serverPort} (ws at /ws)`);
    console.log(`[agmon] wrapper logs at ${logsDir}`);
  });
}

function openLogDirCommand(
  logPath: string | null,
  logsDir: string,
): { command: string; args: string[]; selected: boolean } {
  if (process.platform === 'win32') {
    // explorer.exe exige '/select,' colado ao caminho num argumento só.
    return logPath
      ? { command: 'explorer.exe', args: [`/select,${logPath}`], selected: true }
      : { command: 'explorer.exe', args: [logsDir], selected: false };
  }
  if (process.platform === 'darwin') {
    return logPath
      ? { command: 'open', args: ['-R', logPath], selected: true }
      : { command: 'open', args: [logsDir], selected: false };
  }
  // xdg-open não seleciona arquivos: só a pasta é aberta.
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
      .end('agmon: logId inválido.');
    return;
  }
  const logPath = path.join(logsDir, `${logId}.log`);
  const metaPath = path.join(logsDir, `${logId}.meta.json`);
  const hasLog = await exists(logPath);
  const hasMeta = await exists(metaPath);
  if (!hasLog && !hasMeta) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end(`agmon: nenhum log ou meta encontrado para "${logId}".`);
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
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as HistorySession;
      if (typeof parsed.key === 'string' && typeof parsed.endedAt === 'string') {
        sessions.push({ ...parsed, logId: typeof parsed.logId === 'string' ? parsed.logId : null });
      }
    } catch {
      // Linha truncada por um shutdown no meio da escrita — ignora.
    }
  }
  return sessions;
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
  console.error('[agmon] falha fatal:', err);
  process.exit(1);
});
