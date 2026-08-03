import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { LogBinding } from './tree.js';

interface MetaFile {
  harness: string;
  wrapperPid: number;
  log: string;
  startedAt: string;
  cwd?: string;
}

interface TailState {
  binding: LogBinding;
  logPath: string;
  offset: number;
  /** Trailing partial line kept until its newline arrives. */
  carry: string;
  buffer: string[];
  /** Receive timestamps (ms) of the lines, for the per-minute rate. */
  lineTimes: number[];
}

const RING_SIZE = 500;
const RATE_RING_SIZE = 600;
const RATE_WINDOW_MS = 60_000;
const MAX_LINE = 8192;
const LOG_ID_RE = /^[A-Za-z0-9._-]+$/;
const LOG_NAME_RE = /^[A-Za-z0-9._-]+\.log$/;

export class LogWatcher {
  private tails = new Map<string, TailState>();
  private timer: NodeJS.Timeout | null = null;
  private scanning = false;

  constructor(
    private logsDir: string,
    private onLines: (logId: string, harness: string, lines: string[]) => void,
  ) {}

  start(intervalMs = 1000): void {
    this.timer = setInterval(() => void this.scan(), intervalMs);
    void this.scan();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  getBindings(): LogBinding[] {
    return [...this.tails.values()].map((t) => t.binding);
  }

  getLogPath(logId: string): string | null {
    return this.tails.get(logId)?.logPath ?? null;
  }

  /** Lines received in the last 60s, per logId. */
  getRates(): Map<string, number> {
    const cutoff = Date.now() - RATE_WINDOW_MS;
    const rates = new Map<string, number>();
    for (const t of this.tails.values()) {
      let count = 0;
      for (let i = t.lineTimes.length - 1; i >= 0 && t.lineTimes[i] >= cutoff; i--) count++;
      rates.set(t.binding.logId, count);
    }
    return rates;
  }

  getTails(): { logId: string; harness: string; lines: string[] }[] {
    return [...this.tails.values()].map((t) => ({
      logId: t.binding.logId,
      harness: t.binding.harness,
      lines: t.buffer,
    }));
  }

  private async scan(): Promise<void> {
    if (this.scanning) return;
    this.scanning = true;
    try {
      await this.discoverMetaFiles();
      await Promise.all([...this.tails.values()].map((t) => this.tail(t)));
    } catch {
      // The logs dir may not exist until the first wrapper run.
    } finally {
      this.scanning = false;
    }
  }

  private async discoverMetaFiles(): Promise<void> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.logsDir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.endsWith('.meta.json')) continue;
      const logId = entry.replace(/\.meta\.json$/, '');
      if (!LOG_ID_RE.test(logId)) continue;
      if (this.tails.has(logId)) continue;
      try {
        const metaPath = path.join(this.logsDir, entry);
        const meta = JSON.parse(await fs.readFile(metaPath, 'utf8')) as MetaFile;
        if (typeof meta.wrapperPid !== 'number' || typeof meta.log !== 'string' || !meta.log) continue;
        // Meta files are attacker-writable: any process can drop one in logs/.
        const logPath = path.resolve(this.logsDir, meta.log);
        const rel = path.relative(this.logsDir, logPath);
        if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) continue;
        if (!LOG_NAME_RE.test(path.basename(logPath))) continue;
        this.tails.set(logId, {
          binding: {
            logId,
            wrapperPid: meta.wrapperPid,
            harness: meta.harness,
            cwd: typeof meta.cwd === 'string' ? meta.cwd : null,
          },
          logPath,
          offset: 0,
          carry: '',
          buffer: [],
          lineTimes: [],
        });
      } catch {
        // Meta file mid-write or malformed — retry on the next scan.
      }
    }
  }

  private async tail(t: TailState): Promise<void> {
    let handle: fs.FileHandle | undefined;
    try {
      handle = await fs.open(t.logPath, 'r');
      const { size } = await handle.stat();
      if (size < t.offset) t.offset = 0; // truncated/rotated
      if (size === t.offset) return;
      const length = size - t.offset;
      const buf = Buffer.alloc(Number(length));
      await handle.read(buf, 0, buf.length, t.offset);
      t.offset = size;

      const text = t.carry + buf.toString('utf8');
      const parts = text.split(/\r\n|\n|\r/);
      const tail = parts.pop() ?? '';
      t.carry = tail.length > MAX_LINE ? tail.slice(0, MAX_LINE) : tail;
      const lines = parts.filter((l) => l.length > 0).map(stripAnsi);
      if (lines.length === 0) return;

      t.buffer.push(...lines);
      if (t.buffer.length > RING_SIZE) t.buffer.splice(0, t.buffer.length - RING_SIZE);

      const at = Date.now();
      for (let i = 0; i < lines.length; i++) t.lineTimes.push(at);
      if (t.lineTimes.length > RATE_RING_SIZE) {
        t.lineTimes.splice(0, t.lineTimes.length - RATE_RING_SIZE);
      }

      this.onLines(t.binding.logId, t.binding.harness, lines);
    } catch {
      // Log file not created yet or briefly locked by the writer.
    } finally {
      await handle?.close();
    }
  }
}

// TUIs emit heavy escape sequences when stdout is a pipe.
// The OSC branch excludes ESC from the negated class so a missing terminator
// stops at the next ESC instead of rescanning the whole line.
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[()][A-Z0-9]/g;

function stripAnsi(line: string): string {
  return (line.length > MAX_LINE ? line.slice(0, MAX_LINE) : line).replace(ANSI_RE, '');
}
