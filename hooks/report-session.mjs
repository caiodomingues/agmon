#!/usr/bin/env node
// SessionStart hook: reports the session id together with the PID chain of the
// process running it, so agmon can bind hook events to a node in the graph.
// Hooks must never disturb the agent: every failure exits 0 silently.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIG_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'config', 'harnesses.json');
const DEFAULT_PORT = 4600;
const MAX_DEPTH = 15;
const POST_TIMEOUT_MS = 1500;
const PROBE_TIMEOUT_MS = 4000;

async function readStdin() {
  if (process.stdin.isTTY) return null;
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  if (chunks.length === 0) return null;
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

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

/** Port the dashboard listens on; anything unexpected falls back to the default. */
async function resolvePort() {
  try {
    const parsed = JSON.parse((await readFile(CONFIG_FILE, 'utf8')).replace(/^﻿/, ''));
    const port = parsed?.serverPort;
    if (Number.isInteger(port) && port > 0 && port < 65536) return port;
  } catch {
    // Config missing or unreadable: never let it disturb the agent.
  }
  return DEFAULT_PORT;
}

async function main() {
  const hook = await readStdin();
  const sessionId = hook && typeof hook.session_id === 'string' ? hook.session_id : null;
  if (!sessionId) return;
  const endpoint = `http://127.0.0.1:${await resolvePort()}/api/events`;
  const pids = await collectPids();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POST_TIMEOUT_MS);
  try {
    await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agmon: 'session-pids',
        session_id: sessionId,
        cwd: typeof hook.cwd === 'string' ? hook.cwd : null,
        pids,
      }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

// Nothing here may outlive the agent's own startup.
setTimeout(() => process.exit(0), PROBE_TIMEOUT_MS + POST_TIMEOUT_MS + 2000).unref();

main().then(
  () => process.exit(0),
  () => process.exit(0),
);
