import { execFile } from 'node:child_process';
import type { RawProcess } from '../types.js';
import type { PlatformPoller } from './types.js';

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

interface CimRow {
  pid: number;
  ppid: number;
  name: string;
  cmd: string | null;
  created: string | null;
  mem: number | null;
  /** Kernel + user CPU time in 100ns units. */
  cpu: number | null;
}

/** Parses the JSON emitted by PS_SCRIPT. Rows without pid/ppid are dropped. */
export function parseCimJson(stdout: string): RawProcess[] {
  const parsed: unknown = JSON.parse(stdout);
  const rows: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  const out: RawProcess[] = [];
  for (const row of rows) {
    if (!isCimRow(row)) continue;
    out.push({
      pid: row.pid,
      ppid: row.ppid,
      name: typeof row.name === 'string' ? row.name : '',
      cmd: typeof row.cmd === 'string' ? row.cmd : null,
      created: typeof row.created === 'string' ? row.created : null,
      mem: typeof row.mem === 'number' ? row.mem : null,
      cpuMs: typeof row.cpu === 'number' ? row.cpu / 10_000 : null,
    });
  }
  return out;
}

export function createWin32Poller(): PlatformPoller {
  return {
    query(): Promise<RawProcess[]> {
      return new Promise((resolve, reject) => {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-EncodedCommand', ENCODED],
          { maxBuffer: 64 * 1024 * 1024, windowsHide: true },
          (err, stdout) => {
            if (err) return reject(err);
            try {
              resolve(parseCimJson(stdout));
            } catch (e) {
              reject(new Error(`bad JSON from PowerShell: ${(e as Error).message}`));
            }
          },
        );
      });
    },
  };
}

function isCimRow(row: unknown): row is CimRow {
  return (
    typeof row === 'object' &&
    row !== null &&
    typeof (row as CimRow).pid === 'number' &&
    typeof (row as CimRow).ppid === 'number'
  );
}
