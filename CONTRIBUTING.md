# Contributing

Thanks for taking a look. Issues and pull requests are both welcome, and bug
reports from Linux and macOS are especially useful right now: agmon started on
Windows and that is still where it gets the most use.

## Getting set up

```sh
npm install
npm run dev
```

That starts the backend on port 4600 and the dashboard on http://localhost:5173.
You need Node.js 20 or newer. Nothing else is required, and nothing leaves your
machine.

## Before opening a pull request

```sh
npm run typecheck
npm run build
```

Both must pass. There is no test suite yet, so please say in the pull request
how you verified the change against a real agent running on your machine.

Keep changes focused: one problem per pull request is much easier to review.

## Code conventions

- TypeScript with `strict` on, two spaces, single quotes, explicit return types.
- Comments explain a constraint the code cannot express, and nothing else. No
  comments that narrate the change, restate the next line, or reference the
  diff. When in doubt, leave it out.
- Everything user-facing in the UI goes through `web/src/i18n`. Adding a
  language is one new file plus an entry in `LANGS`.
- Server messages, log output and code comments are in English.

## Where things live

| Path | What it does |
| --- | --- |
| `server/src/platform/` | Per-OS process table reading (Windows CIM, Linux `/proc`, macOS `ps`). |
| `server/src/tree.ts` | Agent detection, the invocation tree, activity and anomalies. |
| `server/src/logs.ts` | Tailing wrapper logs and computing their line rate. |
| `server/src/events.ts` | Claude Code hook events and session state. |
| `server/src/index.ts` | HTTP routes, WebSocket, history, kill and export. |
| `web/src/graph/` | The process graph and its nodes. |
| `web/src/panel/` | Side panel: session trace, logs, sparklines, actions. |
| `wrappers/` | Optional log-capture wrappers and their installers. |
| `hooks/` | Claude Code hook entry points. They are installed globally, so anything added here runs on every session on the machine: gate on `livePort()` and exit 0 on every path. |

## Adding a new agent to detect

Most of the time this is just a new entry in `config/harnesses.json` with an
`id`, `label`, `color` and one or more regex `patterns`. Patterns are matched
against the executable name first, then the full command line. If the agent
should also stream logs, add a matching wrapper function to your shell profile
following the format in the installer scripts.

## Security

Please do not open a public issue for security problems. See
[SECURITY.md](SECURITY.md) for how to report them privately.
