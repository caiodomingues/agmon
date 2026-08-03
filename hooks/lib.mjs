// Shared by the Claude Code hook entry points.
//
// The dashboard writes a heartbeat while it runs. Without a fresh one the hooks
// do no work at all: they are installed globally, so every session on the
// machine pays for them, including the ones started with agmon closed.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HEARTBEAT_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'data',
  'server.json',
);
// Must exceed the server's refresh interval by enough that a slow write does
// not read as a dead dashboard.
const HEARTBEAT_MAX_AGE_MS = 45_000;
const POST_TIMEOUT_MS = 1500;

export async function readStdin() {
  if (process.stdin.isTTY) return null;
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  if (chunks.length === 0) return null;
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to someone else.
    return err?.code === 'EPERM';
  }
}

/**
 * Port the dashboard is listening on right now, or null when it is not running.
 * The timestamp alone would survive a reboot that reassigned the pid, and the
 * pid alone would survive a kill -9, so both have to check out.
 */
export async function livePort() {
  let beat;
  try {
    beat = JSON.parse((await readFile(HEARTBEAT_FILE, 'utf8')).replace(/^﻿/, ''));
  } catch {
    return null;
  }
  const { pid, port, updatedAt } = beat ?? {};
  if (!Number.isInteger(port) || port <= 0 || port >= 65536) return null;
  if (!Number.isInteger(updatedAt) || Date.now() - updatedAt > HEARTBEAT_MAX_AGE_MS) return null;
  if (!Number.isInteger(pid) || pid <= 0 || !alive(pid)) return null;
  return port;
}

export async function post(port, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POST_TIMEOUT_MS);
  try {
    await fetch(`http://127.0.0.1:${port}/api/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Hooks must never disturb the agent: every path out of them exits 0. */
export function runSilently(main, watchdogMs) {
  setTimeout(() => process.exit(0), watchdogMs).unref();
  main().then(
    () => process.exit(0),
    () => process.exit(0),
  );
}
