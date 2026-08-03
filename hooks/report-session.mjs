#!/usr/bin/env node
// SessionStart hook: reports the session id together with the PID chain of the
// process running it, so agmon can bind hook events to a node in the graph.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { livePort, post, readStdin, runSilently } from './lib.mjs';

const MAX_DEPTH = 15;
const PROBE_TIMEOUT_MS = 4000;

function run(command, args) {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout: PROBE_TIMEOUT_MS, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });
}

/** Map of pid -> ppid for the whole machine (one spawn, Windows is slow). */
async function win32ParentMap() {
  const stdout = await run('powershell.exe', [
    '-NoProfile',
    '-Command',
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress',
  ]);
  const parsed = JSON.parse(stdout);
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  const map = new Map();
  for (const row of rows) {
    if (row && typeof row.ProcessId === 'number') {
      map.set(row.ProcessId, typeof row.ParentProcessId === 'number' ? row.ParentProcessId : 0);
    }
  }
  return map;
}

async function parentOfPosix(pid) {
  if (process.platform === 'linux') {
    const stat = await readFile(`/proc/${pid}/stat`, 'utf8');
    // The comm field may contain spaces and parentheses; ppid follows the last ')'.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return Number.parseInt(fields[1], 10);
  }
  const stdout = await run('ps', ['-o', 'ppid=', '-p', String(pid)]);
  return Number.parseInt(stdout.trim(), 10);
}

/** Ancestors of this process, nearest first. A partial chain is still useful. */
async function collectPids() {
  const pids = [];
  const seen = new Set([process.pid]);
  let current = process.ppid;
  let parents = null;
  if (process.platform === 'win32') {
    try {
      parents = await win32ParentMap();
    } catch {
      return [current];
    }
  }
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    if (!Number.isFinite(current) || current <= 0 || seen.has(current)) break;
    seen.add(current);
    pids.push(current);
    try {
      current = parents ? parents.get(current) ?? 0 : await parentOfPosix(current);
    } catch {
      break;
    }
  }
  return pids;
}

async function main() {
  const hook = await readStdin();
  const sessionId = hook && typeof hook.session_id === 'string' ? hook.session_id : null;
  if (!sessionId) return;
  // Walking the process table costs a PowerShell spawn on Windows, so the
  // dashboard has to be up before any of it is worth doing.
  const port = await livePort();
  if (port === null) return;
  await post(port, {
    agmon: 'session-pids',
    session_id: sessionId,
    cwd: typeof hook.cwd === 'string' ? hook.cwd : null,
    pids: await collectPids(),
  });
  // The correlation payload carries no timeline entry, so the event itself
  // still has to go through, and only after the pids bound it to a node.
  await post(port, hook);
}

runSilently(main, PROBE_TIMEOUT_MS + 3500);
