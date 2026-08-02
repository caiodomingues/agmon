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
  /** Tempo acumulado desde a última amostra com cpu acima do limiar. */
  idleStreakMs: number;
  lastPollAt: number | null;
}

const MAX_CHILDREN = 15;
const CHILD_CMD_MAX = 120;
const HISTORY_SIZE = 90;
const IDLE_CPU_PERCENT = 1;
const DEFAULT_IDLE_MINUTES = 5;
const DEFAULT_RAM_GROWTH_SAMPLES = 30;
const RAM_GROWTH_RATIO = 0.2;
/** Colchão para o ruído de amostragem do working set. */
const RAM_DIP_TOLERANCE_MB = 1;

// Shells apenas invocam harnesses, nunca SÃO um harness — sem isso, o
// powershell que roda o wrapper (cmdline contém "agmon.ps1 opencode ...")
// viraria um nó falso.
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

  /** Ingest a full poll and return the current set of nodes to display. */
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
        cmd: p.cmd ?? '(sem permissão para ler a linha de comando)',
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
      // A dead parent stays valid (it is still tracked); only prune the edge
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
    // Um poll atrasado (ou o backend suspenso) não deve inflar os contadores
    // além de um intervalo nominal.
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
      ? 'ativo'
      : counters.idleStreakMs < this.idleThresholdMs
        ? 'ocioso'
        : 'inativo-longo';

    return {
      state,
      activeMs: counters.activeMs,
      idleMs: counters.idleMs,
      logLinesPerMin: logId ? logRates.get(logId) ?? 0 : null,
    };
  }

  /**
   * Live non-harness descendants: the walk stops at any harness process, which
   * owns its own node (and therefore its own subtree) in the graph.
   */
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
    // O nome do executável decide primeiro: a cmdline carrega o prompt do
    // agente, e um prompt que cite "claude" classificaria errado um opencode.
    for (const h of this.harnessRegexes) {
      if (h.regexes.some((r) => r.test(p.name))) return h.id;
    }
    for (const h of this.harnessRegexes) {
      if (h.regexes.some((r) => r.test(cmd))) return h.id;
    }
    return null;
  }

  /**
   * Walks the parent chain in the full process table and returns the nearest
   * ancestor that is itself a harness — intermediate shells (cmd, powershell,
   * bash) are collapsed so the graph shows "claude invoked opencode" directly.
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
  if (state === 'inativo-longo') out.push('cpu-zerada');
  if (isRamGrowing(memHistory, samples)) out.push('ram-crescente');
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
