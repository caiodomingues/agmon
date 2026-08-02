#!/usr/bin/env node
// Merges agmon's hooks into ~/.claude/settings.json. Idempotent: running it
// twice yields the same file. Usage:
//   node scripts/install-claude-hooks.mjs [--dry-run] [--uninstall]
import { homedir } from 'node:os';
import path from 'node:path';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SETTINGS_DIR = path.join(homedir(), '.claude');
const SETTINGS_FILE = path.join(SETTINGS_DIR, 'settings.json');
const ENDPOINT = 'http://127.0.0.1:4600/api/events';
const REPORTER = path.join(ROOT, 'hooks', 'report-session.mjs');
const COMMAND = `node "${REPORTER}"`;
// Every event agmon's SessionRegistry understands, minus SessionStart, which
// also needs the PID chain and therefore runs the reporter script.
const HTTP_EVENTS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'SessionEnd',
  'Notification',
];

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const uninstall = args.has('--uninstall');

function isAgmonHook(hook) {
  if (!hook || typeof hook !== 'object') return false;
  if (hook.type === 'http') return hook.url === ENDPOINT;
  if (hook.type === 'command') return typeof hook.command === 'string' && hook.command.includes('report-session.mjs');
  return false;
}

/** Drops agmon entries from one event, leaving foreign hooks untouched. */
function stripEvent(entries) {
  if (!Array.isArray(entries)) return [];
  const kept = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      kept.push(entry);
      continue;
    }
    const hooks = Array.isArray(entry.hooks) ? entry.hooks.filter((h) => !isAgmonHook(h)) : entry.hooks;
    if (Array.isArray(hooks) && hooks.length === 0) continue;
    kept.push(hooks === entry.hooks ? entry : { ...entry, hooks });
  }
  return kept;
}

function addHook(hooks, event, hook) {
  const entries = stripEvent(hooks[event]);
  // A matcher-less entry runs for every tool / source of the event.
  entries.push({ hooks: [hook] });
  hooks[event] = entries;
}

async function readSettings() {
  try {
    const text = await readFile(SETTINGS_FILE, 'utf8');
    const parsed = JSON.parse(text.replace(/^﻿/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('settings.json is not a JSON object');
    }
    return { settings: parsed, existed: true };
  } catch (err) {
    if (err && err.code === 'ENOENT') return { settings: {}, existed: false };
    throw err;
  }
}

async function main() {
  const { settings, existed } = await readSettings();
  const hooks =
    settings.hooks && typeof settings.hooks === 'object' && !Array.isArray(settings.hooks)
      ? { ...settings.hooks }
      : {};

  const events = ['SessionStart', ...HTTP_EVENTS];
  for (const event of events) {
    const stripped = stripEvent(hooks[event]);
    if (stripped.length > 0) hooks[event] = stripped;
    else delete hooks[event];
  }

  if (!uninstall) {
    // SessionStart needs the ancestor PID chain, which only a local process can
    // read; the remaining events are posted directly by Claude Code.
    addHook(hooks, 'SessionStart', { type: 'command', command: COMMAND, async: true, timeout: 15 });
    for (const event of HTTP_EVENTS) {
      addHook(hooks, event, { type: 'http', url: ENDPOINT, timeout: 5 });
    }
  }

  const next = { ...settings };
  if (Object.keys(hooks).length > 0) next.hooks = hooks;
  else delete next.hooks;

  const json = `${JSON.stringify(next, null, 2)}\n`;
  const action = uninstall ? 'uninstall' : 'install';
  if (dryRun) {
    console.log(`[agmon] dry run (${action}) - ${SETTINGS_FILE} would become:\n`);
    console.log(json);
    return;
  }

  await mkdir(SETTINGS_DIR, { recursive: true });
  if (existed) {
    await copyFile(SETTINGS_FILE, `${SETTINGS_FILE}.bak`);
    console.log(`[agmon] backup written to ${SETTINGS_FILE}.bak`);
  }
  await writeFile(SETTINGS_FILE, json, 'utf8');
  if (uninstall) {
    console.log(`[agmon] hooks removed from ${SETTINGS_FILE}`);
    return;
  }
  console.log(`[agmon] hooks installed in ${SETTINGS_FILE}`);
  console.log(`[agmon] events posted to ${ENDPOINT}; start the dashboard to collect them.`);
  console.log('[agmon] restart running Claude Code sessions to pick up the new hooks.');
}

main().catch((err) => {
  console.error(`[agmon] hook setup failed: ${err.message}`);
  process.exit(1);
});
