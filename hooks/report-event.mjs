#!/usr/bin/env node
// Hook entry point for the events that only need forwarding: reads the raw
// Claude Code payload on stdin and posts it to the dashboard unchanged.
import { livePort, post, readStdin, runSilently } from './lib.mjs';

async function main() {
  // stdin is drained before anything else so the agent's write never hits a
  // closed pipe, whatever this process decides to do next.
  const hook = await readStdin();
  if (!hook || typeof hook.session_id !== 'string') return;
  const port = await livePort();
  if (port === null) return;
  await post(port, hook);
}

runSilently(main, 3500);
