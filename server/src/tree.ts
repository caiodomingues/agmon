import type { Activity, ActivityState, AgmonConfig, ChildProc, ProcessNode } from './types.js';
import type { PolledProcess } from './poller.js';

export interface LogBinding {
  logId: string;
  /** PID of the wrapper shell that started the harness. */
  wrapperPid: number;
  harness: string;
  cwd: string | null;
}

export interface TreeUpdate {
  nodes: ProcessNode[];
  /** Nodes that got their endedAt stamped during this very poll. */
  justEnded: ProcessNode[];
}

interface TrackedNode extends ProcessNode {
  lastSeen: number;
}

interface ActivityCounters {
  activeMs: number;
  idleMs: number;
  /** Time accumulated since the last sample with CPU above the threshold. */
  idleStreakMs: number;
  lastPollAt: number | null;
}

const MAX_CHILDREN = 15;
const CHILD_CMD_MAX = 120;
/** /proc/<pid>/cmdline can reach megabytes; the node is broadcast every poll. */
const NODE_CMD_MAX = 2000;
const HISTORY_SIZE = 90;
const IDLE_CPU_PERCENT = 1;
const DEFAULT_IDLE_MINUTES = 5;
const DEFAULT_RAM_GROWTH_SAMPLES = 30;
const RAM_GROWTH_RATIO = 0.2;
/** Headroom for working-set sampling noise. */
const RAM_DIP_TOLERANCE_MB = 1;

// Shells only invoke harnesses, they never ARE one: without this the
// powershell running the wrapper (its cmdline contains "agmon.ps1 opencode
// ...") would show up as a bogus node.
const SHELL_NAMES = new Set([
  'powershell.exe',
  'pwsh.exe',
  'cmd.exe',
  'conhost.exe',
  'bash.exe',
  'sh.exe',
  'zsh.exe',
  'wsl.exe',
  'powershell',
  'pwsh',
  'cmd',
  'bash',
  'sh',
  'zsh',
  'fish',
  'dash',
  'ksh',
  'csh',
  'tcsh',
  'tmux',
  'screen',
  'script',
  'login',
  'sshd',
]);

export class ProcessTree {
  private nodes = new Map<string, TrackedNode>();
  private histories = new Map<string, { cpu: number[]; mem: number[] }>();
  private counters = new Map<string, ActivityCounters>();
  private harnessRegexes: { id: string; regexes: RegExp[] }[];
  private ignoreRegexes: RegExp[];
  private idleThresholdMs: number;
  private ramGrowthSamples: number;

  constructor(private config: AgmonConfig) {
    this.idleThresholdMs =
      (config.activity?.idleMinutes ?? DEFAULT_IDLE_MINUTES) * 60_000;
    this.ramGrowthSamples = config.activity?.ramGrowthSamples ?? DEFAULT_RAM_GROWTH_SAMPLES;
    this.harnessRegexes = config.harnesses.map((h) => ({
      id: h.id,
      regexes: h.patterns.map((p) => new RegExp(p, 'i')),
    }));
    this.ignoreRegexes = config.ignorePatterns.map((p) => new RegExp(p, 'i'));
  }

  update(
    procs: PolledProcess[],
    bindings: LogBinding[],
    logRates: Map<string, number> = new Map(),
  ): TreeUpdate {
    const now = Date.now();
    const byPid = new Map<number, PolledProcess>();
    const byPpid = new Map<number, PolledProcess[]>();
    for (const p of procs) byPid.set(p.pid, p);
    for (const p of procs) {
      const siblings = byPpid.get(p.ppid);
      if (siblings) siblings.push(p);
      else byPpid.set(p.ppid, [p]);
    }

    const aliveKeys = new Set<string>();
    for (const p of procs) {
      const harnessId = this.matchHarness(p);
      if (!harnessId) continue;
      const key = `${p.pid}:${p.created ?? 'unknown'}`;
      aliveKeys.add(key);

      const parent = this.nearestHarnessAncestor(p, byPid);
      const existing = this.nodes.get(key);
      const memMB = p.mem != null ? Math.round(p.mem / 1024 / 1024) : null;
      const logId = existing?.logId ?? this.matchLog(p, byPid, bindings);
      const history = this.pushHistory(key, p.cpuPercent, memMB);
      const activity = this.pushActivity(key, p.cpuPercent, now, logId, logRates);
      const node: TrackedNode = {
        key,
        pid: p.pid,
        ppid: p.ppid,
        name: p.name,
        cmd: truncate(p.cmd ?? '(command line not readable: access denied)', NODE_CMD_MAX),
        harnessId,
        startedAt: p.created,
        endedAt: null,
        cpuPercent: p.cpuPercent,
        memMB,
        parentKey: parent ? `${parent.pid}:${parent.created ?? 'unknown'}` : null,
        logId,
        cwd: existing?.cwd ?? (logId ? bindings.find((b) => b.logId === logId)?.cwd ?? null : null),
        children: this.collectChildren(p, byPpid),
        cpuHistory: history.cpu,
        memHistory: history.mem,
        activity,
        anomalies: detectAnomalies(activity.state, history.mem, this.ramGrowthSamples),
        // Filled by the SessionRegistry after the update, from hook events.
        session: null,
        lastSeen: now,
      };
      this.nodes.set(key, node);
    }

    const justEnded: ProcessNode[] = [];
    for (const node of this.nodes.values()) {
      if (!aliveKeys.has(node.key) && node.endedAt === null) {
        node.endedAt = new Date(now).toISOString();
        node.cpuPercent = null;
        node.anomalies = [];
        this.counters.delete(node.key);
        justEnded.push(toPublic(node));
      }
      // A dead parent stays valid while still tracked; the edge is only pruned
      // once the parent node itself has been purged.
      if (node.parentKey && !this.nodes.has(node.parentKey)) {
        node.parentKey = null;
      }
    }

    for (const [key, node] of this.nodes) {
      if (node.endedAt && now - Date.parse(node.endedAt) > this.config.retainEndedMs) {
        this.nodes.delete(key);
        this.histories.delete(key);
        this.counters.delete(key);
      }
    }

    return { nodes: [...this.nodes.values()].map(toPublic), justEnded };
  }

  private pushHistory(
    key: string,
    cpuPercent: number | null,
    memMB: number | null,
  ): { cpu: number[]; mem: number[] } {
    let entry = this.histories.get(key);
    if (!entry) {
      entry = { cpu: [], mem: [] };
      this.histories.set(key, entry);
    }
    entry.cpu.push(cpuPercent ?? 0);
    entry.mem.push(memMB ?? 0);
    if (entry.cpu.length > HISTORY_SIZE) entry.cpu.splice(0, entry.cpu.length - HISTORY_SIZE);
    if (entry.mem.length > HISTORY_SIZE) entry.mem.splice(0, entry.mem.length - HISTORY_SIZE);
    return { cpu: [...entry.cpu], mem: [...entry.mem] };
  }

  private pushActivity(
    key: string,
    cpuPercent: number | null,
    now: number,
    logId: string | null,
    logRates: Map<string, number>,
  ): Activity {
    let counters = this.counters.get(key);
    if (!counters) {
      counters = { activeMs: 0, idleMs: 0, idleStreakMs: 0, lastPollAt: null };
      this.counters.set(key, counters);
    }
    // A late poll (or a suspended backend) must not inflate the counters
    // beyond a few nominal intervals.
    const elapsed =
      counters.lastPollAt === null
        ? this.config.pollIntervalMs
        : Math.min(now - counters.lastPollAt, this.config.pollIntervalMs * 3);
    counters.lastPollAt = now;

    const active = (cpuPercent ?? 0) > IDLE_CPU_PERCENT;
    if (active) {
      counters.activeMs += elapsed;
      counters.idleStreakMs = 0;
    } else {
      counters.idleMs += elapsed;
      counters.idleStreakMs += elapsed;
    }

    const state: ActivityState = active
      ? 'active'
      : counters.idleStreakMs < this.idleThresholdMs
        ? 'idle'
        : 'idle-long';

    return {
      state,
      activeMs: counters.activeMs,
      idleMs: counters.idleMs,
      logLinesPerMin: logId ? logRates.get(logId) ?? 0 : null,
    };
  }

  /** The walk stops at any harness process, which owns its own node/subtree. */
  private collectChildren(
    root: PolledProcess,
    byPpid: Map<number, PolledProcess[]>,
  ): ChildProc[] {
    const out: ChildProc[] = [];
    const visited = new Set<number>([root.pid]);
    const queue = [root.pid];
    while (queue.length > 0 && out.length < MAX_CHILDREN) {
      const pid = queue.shift() as number;
      for (const child of byPpid.get(pid) ?? []) {
        if (visited.has(child.pid)) continue;
        visited.add(child.pid);
        if (this.matchHarness(child)) continue;
        out.push({
          pid: child.pid,
          name: child.name,
          cmd: truncate(child.cmd ?? child.name, CHILD_CMD_MAX),
        });
        if (out.length >= MAX_CHILDREN) break;
        queue.push(child.pid);
      }
    }
    return out;
  }

  private matchHarness(p: PolledProcess): string | null {
    if (!p.name || SHELL_NAMES.has(p.name.toLowerCase())) return null;
    const cmd = p.cmd ?? p.name;
    if (this.ignoreRegexes.some((r) => r.test(cmd))) return null;
    // The executable name decides first: the cmdline carries the agent prompt,
    // and a prompt mentioning "claude" would misclassify an opencode process.
    for (const h of this.harnessRegexes) {
      if (h.regexes.some((r) => r.test(p.name))) return h.id;
    }
    for (const h of this.harnessRegexes) {
      if (h.regexes.some((r) => r.test(cmd))) return h.id;
    }
    return null;
  }

  /**
   * Intermediate shells are collapsed so the graph shows "claude invoked
   * opencode" directly.
   */
  private nearestHarnessAncestor(
    p: PolledProcess,
    byPid: Map<number, PolledProcess>,
  ): PolledProcess | null {
    const visited = new Set<number>([p.pid]);
    let current = byPid.get(p.ppid);
    // PID reuse can create bogus cycles in the ppid chain, hence the guards.
    for (let depth = 0; current && depth < 100; depth++) {
      if (visited.has(current.pid)) return null;
      visited.add(current.pid);
      if (this.matchHarness(current)) return current;
      current = byPid.get(current.ppid);
    }
    return null;
  }

  /**
   * A wrapper's meta file records the wrapper shell's PID. The harness it
   * launched is that shell itself or one of its descendants.
   */
  private matchLog(
    p: PolledProcess,
    byPid: Map<number, PolledProcess>,
    bindings: LogBinding[],
  ): string | null {
    if (bindings.length === 0) return null;
    const wrapperPids = new Map(bindings.map((b) => [b.wrapperPid, b.logId]));
    const visited = new Set<number>();
    let current: PolledProcess | undefined = p;
    for (let depth = 0; current && depth < 100; depth++) {
      if (visited.has(current.pid)) return null;
      visited.add(current.pid);
      const logId = wrapperPids.get(current.pid);
      if (logId) return logId;
      current = byPid.get(current.ppid);
    }
    return null;
  }
}

function detectAnomalies(state: ActivityState, memHistory: number[], samples: number): string[] {
  const out: string[] = [];
  if (state === 'idle-long') out.push('cpu-idle');
  if (isRamGrowing(memHistory, samples)) out.push('ram-growth');
  return out;
}

function isRamGrowing(memHistory: number[], samples: number): boolean {
  if (samples < 2 || memHistory.length < samples) return false;
  const window = memHistory.slice(-samples);
  const first = window[0];
  const last = window[window.length - 1];
  if (first <= 0) return false;
  for (let i = 1; i < window.length; i++) {
    if (window[i] < window[i - 1] - RAM_DIP_TOLERANCE_MB) return false;
  }
  return (last - first) / first > RAM_GROWTH_RATIO;
}

function toPublic({ lastSeen: _ignored, ...rest }: TrackedNode): ProcessNode {
  return rest;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
