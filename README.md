# agmon

A local, real-time dashboard for monitoring AI coding agents (Claude Code, Codex, OpenCode, Kimi CLI) as operating-system processes — with a parent → child invocation graph, live log streaming, and timelines.

<!-- screenshot here -->

## Features

- **Invocation graph** — every running agent as a node, linked to the nearest agent ancestor; intermediate shells (`bash`, `zsh`, `pwsh`, `cmd`, …) are collapsed, so "Claude launched OpenCode" shows up as a direct edge.
- **Live log streaming** — opt-in wrappers capture an agent's stdout/stderr and the dashboard tails it in a side panel with search and auto-scroll.
- **CPU / RAM sparklines** — per-process history sampled on every poll.
- **Activity states and anomaly alerts** — idle detection and sustained RAM growth are flagged on the node.
- **Side-by-side log compare** — pin two processes and read their output next to each other.
- **Timeline** — start/end bars for every process seen in the current session.
- **Persistent history and session export** — finished sessions are kept on disk and can be downloaded as a zip containing the log.
- **Project filters** — filter the graph by working directory / harness.
- **Keyboard shortcuts** and a **dark/light** theme.

## Requirements

- Node.js >= 20
- Windows 10/11, Linux, or macOS

Windows is by far the most tested platform — agmon started there. Linux and macOS support is new; issues and reports are very welcome.

## Quick start

```sh
npm install
npm run dev
```

Open **http://localhost:5173**. The backend listens on `:4600` (WebSocket at `/ws`) and Vite proxies to it.

Production (built frontend, single port):

```sh
npm run build
npm start   # http://localhost:4600
```

## How it works

agmon polls the process table every 2 seconds (`pollIntervalMs`), computes CPU% from the delta of accumulated CPU time, and rebuilds the tree.

- **Windows** — a PowerShell `Get-CimInstance Win32_Process` query per poll.
- **Linux** — reads `/proc` directly (`stat`, `cmdline`, `statm`); no child processes are spawned per poll.
- **macOS** — one `ps -axo pid=,ppid=,rss=,time=,lstart=,command=` per poll.

A process counts as an agent when its executable name or full command line matches one of the regexes in `config/harnesses.json`. Shells never count as agents — they only invoke. Each agent node is attached to its **nearest agent ancestor**, which is what collapses the shells in between.

Known limitation of the command-line heuristic: an agent's command line often contains its own prompt, so an unrelated process whose command line merely *mentions* a harness name (for example a grep for `claude`) can show up as a node. Narrow the patterns or use `ignorePatterns` if this becomes noisy.

Processes whose details cannot be read (permission denied, or the process exited mid-poll) are skipped without breaking the poll. Finished processes stay dimmed on the graph for 5 minutes (`retainEndedMs`).

## Log capture wrappers (optional)

**The wrappers are not required for monitoring.** Any agent started normally shows up with its tree, CPU/RAM, and timeline. The wrappers only add log capture: no OS lets you attach to the stdout of a process that is already running, so capture has to be opted into at launch time.

Install the shell functions (idempotent):

```powershell
# Windows, PowerShell
.\wrappers\install-wrappers.ps1
```

```sh
# Linux / macOS, bash or zsh
bash wrappers/install-wrappers.sh
```

Then, in a new terminal:

```sh
claude-mon -p "explain this repo"
codex-mon ...
opencode-mon run "fix tests"
kimi-mon ...
# or the generic form:
agmon <command> <args...>
```

On Windows `cmd.exe`, use the `wrappers\agmon.cmd` shim by full path, or add `wrappers` to your `PATH`:

```cmd
C:\path\to\agmon\wrappers\agmon.cmd claude -p "..."
```

The wrapper writes the combined output to `logs/<harness>-<timestamp>-<pid>.log` (still echoing to your console) plus a `.meta.json` recording the wrapper PID. The backend tails the file and attaches the log to whichever graph node descends from that PID.

- Agents started **without** a wrapper still appear on the dashboard, with a grey log indicator and a note in the side panel.
- Limitation: with stdout on a pipe, most agents detect "not a TTY" and fall back to plain output. That is ideal for one-shot runs like `claude -p "…"`; full interactive TUIs may render degraded in the console.

## Configuration

`config/harnesses.json`:

| Field | Type | Description |
| --- | --- | --- |
| `pollIntervalMs` | number | Process polling interval, in milliseconds. |
| `retainEndedMs` | number | How long finished processes stay visible (dimmed) on the graph. |
| `logsDir` | string | Directory the wrappers write logs to, relative to the repo root. |
| `serverPort` | number | Backend HTTP/WebSocket port. |
| `ignorePatterns` | string[] | Regexes matched against the command line; a hit excludes the process entirely. |
| `activity.idleMinutes` | number | Minutes without meaningful CPU before a process is marked idle. |
| `activity.ramGrowthSamples` | number | Consecutive samples of rising RAM required to raise a growth anomaly. |
| `harnesses[]` | object[] | The agents to detect (see below). |

Adding a new agent:

```json
{
  "id": "aider",
  "label": "Aider",
  "color": "#2ECC71",
  "patterns": ["\\baider\\b"]
}
```

`patterns` are case-insensitive regexes, applied first to the executable name and then to the full command line. Be careful with broad `ignorePatterns`: an agent's command line contains its prompt, so a prompt that mentions the pattern would make that process disappear from the graph.

Restart `npm run dev` after editing the config. For log capture, add a matching wrapper function (`aider-mon`) to your shell profile — the installer scripts show the format.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `/` | Focus the search box |
| `Esc` | Blur search, or close the side panel |
| `↑` / `↓` | Select the previous / next process |
| `t` | Toggle dark / light theme |

## HTTP API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/export/<logId>` | Download a zip with the session's log and metadata. |

## Notes

- Session history is persisted to `data/history.jsonl`.
- The UI is currently in Brazilian Portuguese. Contributions for i18n are welcome.

## Contributing

Issues and pull requests are welcome — bug reports from Linux and macOS especially. Run `npm run typecheck` before submitting, and keep changes focused.

## License

MIT — see [LICENSE](LICENSE).
