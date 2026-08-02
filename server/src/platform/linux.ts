import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import type { RawProcess } from '../types.js';
import type { PlatformPoller } from './types.js';

const DEFAULT_CLK_TCK = 100;
const DEFAULT_PAGE_SIZE = 4096;

export interface ProcStat {
  ppid: number;
  comm: string;
  utimeTicks: number;
  stimeTicks: number;
  starttimeTicks: number;
}

/**
 * Fields are 1-based as in proc(5). comm (field 2) is wrapped in parentheses
 * and may itself contain spaces and parentheses, so everything up to the LAST
 * ')' is peeled off before splitting the remainder on whitespace.
 */
export function parseProcStat(text: string): ProcStat | null {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const comm = text.slice(open + 1, close);
  // rest[0] is field 3 (state), so field N lives at rest[N - 3].
  const rest = text.slice(close + 1).trim().split(/\s+/);
  const ppid = Number(rest[1]);
  const utimeTicks = Number(rest[11]);
  const stimeTicks = Number(rest[12]);
  const starttimeTicks = Number(rest[19]);
  if (
    !Number.isFinite(ppid) ||
    !Number.isFinite(utimeTicks) ||
    !Number.isFinite(stimeTicks) ||
    !Number.isFinite(starttimeTicks)
  ) {
    return null;
  }
  return { ppid, comm, utimeTicks, stimeTicks, starttimeTicks };
}

/** Second field of /proc/<pid>/statm: resident set size, in pages. */
export function parseStatmResidentPages(text: string): number | null {
  const pages = Number(text.trim().split(/\s+/)[1]);
  return Number.isFinite(pages) ? pages : null;
}

/** Boot time in seconds since the epoch, from the 'btime' line of /proc/stat. */
export function parseBtime(text: string): number | null {
  for (const line of text.split('\n')) {
    if (!line.startsWith('btime ')) continue;
    const value = Number(line.slice(6).trim());
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

/** /proc/<pid>/cmdline is NUL-separated and NUL-terminated. */
export function parseCmdline(raw: string): string | null {
  const cmd = raw.replace(/\0+$/, '').replace(/\0/g, ' ').trim();
  return cmd.length > 0 ? cmd : null;
}

export function createLinuxPoller(): PlatformPoller {
  let init: Promise<{ clkTck: number; pageSize: number; btime: number | null }> | null = null;

  const getInit = (): Promise<{ clkTck: number; pageSize: number; btime: number | null }> => {
    if (!init) init = readInit();
    return init;
  };

  return {
    async query(): Promise<RawProcess[]> {
      const { clkTck, pageSize, btime } = await getInit();
      const entries = await fs.readdir('/proc');
      const out: RawProcess[] = [];
      for (const entry of entries) {
        if (!/^\d+$/.test(entry)) continue;
        try {
          const stat = parseProcStat(await fs.readFile(`/proc/${entry}/stat`, 'utf8'));
          if (!stat) continue;
          const pid = Number(entry);
          let mem: number | null = null;
          try {
            const pages = parseStatmResidentPages(await fs.readFile(`/proc/${entry}/statm`, 'utf8'));
            if (pages !== null) mem = pages * pageSize;
          } catch {
            // statm unreadable for this pid — mem stays null.
          }
          let cmd: string | null = null;
          try {
            cmd = parseCmdline(await fs.readFile(`/proc/${entry}/cmdline`, 'utf8'));
          } catch {
            // Kernel threads and denied pids have no readable cmdline.
          }
          out.push({
            pid,
            ppid: stat.ppid,
            name: stat.comm,
            cmd,
            created:
              btime === null
                ? null
                : new Date((btime + stat.starttimeTicks / clkTck) * 1000).toISOString(),
            mem,
            cpuMs: ((stat.utimeTicks + stat.stimeTicks) / clkTck) * 1000,
          });
        } catch {
          // The process exited between readdir and read — drop the row.
        }
      }
      return out;
    },
  };
}

async function readInit(): Promise<{ clkTck: number; pageSize: number; btime: number | null }> {
  const [clkTck, pageSize] = await Promise.all([
    getconf('CLK_TCK', DEFAULT_CLK_TCK),
    getconf('PAGESIZE', DEFAULT_PAGE_SIZE),
  ]);
  let btime: number | null = null;
  try {
    btime = parseBtime(await fs.readFile('/proc/stat', 'utf8'));
  } catch {
    // Without btime the start time cannot be derived; created stays null.
  }
  return { clkTck, pageSize, btime };
}

function getconf(name: string, fallback: number): Promise<number> {
  return new Promise((resolve) => {
    execFile('getconf', [name], (err, stdout) => {
      const value = err ? NaN : Number(stdout.trim());
      resolve(Number.isFinite(value) && value > 0 ? value : fallback);
    });
  });
}
