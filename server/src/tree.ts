import type { AgmonConfig, ProcessNode } from './types.js';
import type { PolledProcess } from './poller.js';

export interface LogBinding {
  logId: string;
  /** PID of the wrapper shell that started the harness. */
  wrapperPid: number;
  harness: string;
}

interface TrackedNode extends ProcessNode {
  lastSeen: number;
}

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
]);

export class ProcessTree {
  private nodes = new Map<string, TrackedNode>();
  private harnessRegexes: { id: string; regexes: RegExp[] }[];
  private ignoreRegexes: RegExp[];

  constructor(private config: AgmonConfig) {
    this.harnessRegexes = config.harnesses.map((h) => ({
      id: h.id,
      regexes: h.patterns.map((p) => new RegExp(p, 'i')),
    }));
    this.ignoreRegexes = config.ignorePatterns.map((p) => new RegExp(p, 'i'));
  }

  /** Ingest a full poll and return the current set of nodes to display. */
  update(procs: PolledProcess[], bindings: LogBinding[]): ProcessNode[] {
    const now = Date.now();
    const byPid = new Map<number, PolledProcess>();
    for (const p of procs) byPid.set(p.pid, p);

    const aliveKeys = new Set<string>();
    for (const p of procs) {
      const harnessId = this.matchHarness(p);
      if (!harnessId) continue;
      const key = `${p.pid}:${p.created ?? 'unknown'}`;
      aliveKeys.add(key);

      const parent = this.nearestHarnessAncestor(p, byPid);
      const existing = this.nodes.get(key);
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
        memMB: p.mem != null ? Math.round(p.mem / 1024 / 1024) : null,
        parentKey: parent ? `${parent.pid}:${parent.created ?? 'unknown'}` : null,
        logId: existing?.logId ?? this.matchLog(p, byPid, bindings),
        lastSeen: now,
      };
      this.nodes.set(key, node);
    }

    for (const node of this.nodes.values()) {
      if (!aliveKeys.has(node.key) && node.endedAt === null) {
        node.endedAt = new Date(now).toISOString();
        node.cpuPercent = null;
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
      }
    }

    return [...this.nodes.values()].map(({ lastSeen: _ignored, ...rest }) => rest);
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
