import { execFile } from 'node:child_process';
import { cpus } from 'node:os';
import type { RawProcess } from './types.js';

// Access-denied rows must still come back with pid/ppid so the tree stays
// intact — hence the per-field null fallbacks instead of dropping the row.
const PS_SCRIPT = `
# Sem isto o stdout sai no codepage OEM (cp850) e acentos de cmdlines viram '?'
# quando o Node decodifica como UTF-8.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
Get-CimInstance Win32_Process | ForEach-Object {
  [pscustomobject]@{
    pid  = [int64]$_.ProcessId
    ppid = [int64]$_.ParentProcessId
    name = $_.Name
    cmd  = $_.CommandLine
    created = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } else { $null }
    mem  = $_.WorkingSetSize
    cpu  = if ($null -ne $_.KernelModeTime) { [int64]($_.KernelModeTime + $_.UserModeTime) } else { $null }
  }
} | ConvertTo-Json -Compress
`;

// -EncodedCommand sidesteps every layer of cmdline quoting.
const ENCODED = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
const CORES = cpus().length || 1;

export interface PolledProcess extends RawProcess {
  cpuPercent: number | null;
}

export class ProcessPoller {
  private prevCpu = new Map<string, { cpu: number; at: number }>();
  private polling = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private intervalMs: number,
    private onSnapshot: (procs: PolledProcess[]) => void,
  ) {}

  start(): void {
    void this.pollOnce();
    this.timer = setInterval(() => void this.pollOnce(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async pollOnce(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const raw = await this.queryProcesses();
      this.onSnapshot(this.withCpuPercent(raw));
    } catch (err) {
      console.error('[poller] poll failed:', (err as Error).message);
    } finally {
      this.polling = false;
    }
  }

  private queryProcesses(): Promise<RawProcess[]> {
    return new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', ENCODED],
        { maxBuffer: 64 * 1024 * 1024, windowsHide: true },
        (err, stdout) => {
          if (err) return reject(err);
          try {
            const parsed = JSON.parse(stdout);
            const rows: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
            resolve(rows.filter(isValidRow));
          } catch (e) {
            reject(new Error(`bad JSON from PowerShell: ${(e as Error).message}`));
          }
        },
      );
    });
  }

  private withCpuPercent(procs: RawProcess[]): PolledProcess[] {
    const now = Date.now();
    const next = new Map<string, { cpu: number; at: number }>();
    const result = procs.map((p) => {
      let cpuPercent: number | null = null;
      if (p.cpu != null && p.created != null) {
        const key = `${p.pid}:${p.created}`;
        const prev = this.prevCpu.get(key);
        next.set(key, { cpu: p.cpu, at: now });
        if (prev && now > prev.at) {
          // CPU times are in 100ns units → /10_000 gives ms.
          const deltaMs = (p.cpu - prev.cpu) / 10_000;
          cpuPercent = Math.max(0, (deltaMs / (now - prev.at) / CORES) * 100);
        }
      }
      return { ...p, cpuPercent };
    });
    this.prevCpu = next;
    return result;
  }
}

function isValidRow(row: unknown): row is RawProcess {
  return (
    typeof row === 'object' &&
    row !== null &&
    typeof (row as RawProcess).pid === 'number' &&
    typeof (row as RawProcess).ppid === 'number'
  );
}
