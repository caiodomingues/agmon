import { createServer } from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { ProcessPoller } from './poller.js';
import { ProcessTree } from './tree.js';
import { LogWatcher } from './logs.js';
import type { AgmonConfig, ServerMsg } from './types.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

async function main(): Promise<void> {
  const config = JSON.parse(
    await fs.readFile(path.join(ROOT, 'config', 'harnesses.json'), 'utf8'),
  ) as AgmonConfig;

  const logsDir = path.resolve(ROOT, config.logsDir);
  await fs.mkdir(logsDir, { recursive: true });

  const tree = new ProcessTree(config);
  const clients = new Set<WebSocket>();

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
    const processes = tree.update(procs, logWatcher.getBindings());
    broadcast({ type: 'snapshot', now: new Date().toISOString(), processes });
  });
  poller.start();

  const webDist = path.join(ROOT, 'web', 'dist');
  const httpServer = createServer(async (req, res) => {
    // Static hosting of the built frontend (production mode). In dev, Vite
    // serves the frontend and proxies /ws here.
    try {
      const urlPath = (req.url ?? '/').split('?')[0];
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
  });

  httpServer.listen(config.serverPort, () => {
    console.log(`[agmon] backend em http://localhost:${config.serverPort} (ws em /ws)`);
    console.log(`[agmon] logs de wrappers em ${logsDir}`);
  });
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
