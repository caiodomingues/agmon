import { execFile } from 'node:child_process';
import type { RawProcess } from '../types.js';
import type { PlatformPoller } from './types.js';

const PS_ARGS = ['-axo', 'pid=,ppid=,rss=,time=,lstart=,command='];
// lstart is fixed-shape ('Wed Aug  2 14:03:04 2026'), which is what keeps the
// command column (free-form, may contain anything) unambiguous.
const LINE_RE =
  /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d:.,-]+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/;

/** ps TIME column: `[[dd-]hh:]mm:ss.cs` → milliseconds. */
export function parseCpuTime(text: string): number | null {
  const dashed = text.split('-');
  if (dashed.length > 2) return null;
  const days = dashed.length === 2 ? Number(dashed[0]) : 0;
  const parts = dashed[dashed.length - 1].split(':');
  if (parts.length < 2 || parts.length > 3 || !Number.isFinite(days)) return null;
  const seconds = Number(parts[parts.length - 1].replace(',', '.'));
  const minutes = Number(parts[parts.length - 2]);
  const hours = parts.length === 3 ? Number(parts[0]) : 0;
  if (!Number.isFinite(seconds) || !Number.isFinite(minutes) || !Number.isFinite(hours)) return null;
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000;
}

export function parsePsLine(line: string): RawProcess | null {
  const m = LINE_RE.exec(line);
  if (!m) return null;
  const pid = Number(m[1]);
  const ppid = Number(m[2]);
  const rssKB = Number(m[3]);
  const cpuMs = parseCpuTime(m[4]);
  const created = new Date(m[5]);
  const command = m[6];
  if (!Number.isFinite(pid) || !Number.isFinite(ppid)) return null;
  const firstToken = command.trim().split(/\s+/)[0] ?? '';
  return {
    pid,
    ppid,
    name: firstToken.split('/').pop() || firstToken,
    cmd: command.length > 0 ? command : null,
    created: Number.isNaN(created.getTime()) ? null : created.toISOString(),
    mem: Number.isFinite(rssKB) ? rssKB * 1024 : null,
    cpuMs,
  };
}

export function parsePsOutput(text: string): RawProcess[] {
  const out: RawProcess[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const row = parsePsLine(line);
    if (row) out.push(row);
  }
  return out;
}

export function createDarwinPoller(): PlatformPoller {
  return {
    query(): Promise<RawProcess[]> {
      return new Promise((resolve, reject) => {
        execFile('ps', PS_ARGS, { maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
          if (err) return reject(err);
          resolve(parsePsOutput(stdout));
        });
      });
    },
  };
}
