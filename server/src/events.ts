import type { ActiveAgent, AgentEvent, ProcessNode, SessionInfo } from './types.js';

/** Correlation payload posted by hooks/report-session.mjs. */
interface SessionPidsPayload {
  agmon: 'session-pids';
  session_id: string;
  cwd?: string | null;
  pids?: number[];
}

export interface IngestResult {
  sessionId: string;
  /** null for correlation payloads, which carry no timeline entry. */
  event: AgentEvent | null;
}

interface TrackedAgent extends ActiveAgent {
  lastSeen: number;
}

interface SessionState {
  info: SessionInfo;
  cwd: string | null;
  /** Ancestor PID chain reported by the session, nearest first. */
  pids: number[];
  resolvedPid: number | null;
  endedAt: number | null;
  lastEventMs: number;
  events: AgentEvent[];
  agents: Map<string, TrackedAgent>;
}

const HARNESS_ID = 'claude';
const RING_SIZE = 100;
/** Workflow subagents never emit SubagentStop, so idle ones are swept. */
const AGENT_IDLE_MS = 5 * 60_000;
const REPLAY_SIZE = 50;
const REPLAY_SESSIONS = 32;
const DETAIL_MAX = 120;
const ENDED_RETAIN_MS = 5 * 60_000;
const STALE_RETAIN_MS = 60 * 60_000;
const MAX_SESSIONS = 64;

/** Hooks that produce a timeline entry; anything else must not create state. */
const KNOWN_HOOKS = new Set([
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'SessionEnd',
  'Notification',
]);

export class SessionRegistry {
  private sessions = new Map<string, SessionState>();

  /**
   * Accepts raw Claude Code hook payloads and the correlation payload from
   * hooks/report-session.mjs. Unknown shapes and unknown events are dropped.
   */
  ingest(payload: unknown): IngestResult | null {
    const body = asRecord(payload);
    if (!body) return null;
    const sessionId = asString(body.session_id);
    if (!sessionId) return null;

    if (body.agmon === 'session-pids') {
      const pids = (body as unknown as SessionPidsPayload).pids;
      const state = this.ensure(sessionId, asString(body.cwd));
      if (Array.isArray(pids)) {
        state.pids = pids.filter((p): p is number => typeof p === 'number' && p > 0);
      }
      return { sessionId, event: null };
    }

    const hookEvent = asString(body.hook_event_name);
    if (!hookEvent || !KNOWN_HOOKS.has(hookEvent)) return null;
    const state = this.ensure(sessionId, asString(body.cwd));
    this.trackAgent(state, hookEvent, body);
    const event = this.apply(state, hookEvent, body);
    if (!event) return null;

    state.lastEventMs = Date.now();
    state.info.lastEventAt = event.at;
    state.events.push(event);
    if (state.events.length > RING_SIZE) {
      state.events.splice(0, state.events.length - RING_SIZE);
    }
    return { sessionId, event };
  }

  /**
   * Subagents are tracked by the agent_id every hook payload carries, because
   * SubagentStart only fires for Task agents — workflow subagents announce
   * themselves solely through their tool events.
   */
  private trackAgent(
    state: SessionState,
    hookEvent: string,
    body: Record<string, unknown>,
  ): void {
    const now = Date.now();
    const agentId = asString(body.agent_id);
    if (!agentId) {
      this.syncAgents(state);
      return;
    }
    if (hookEvent === 'SubagentStop') {
      state.agents.delete(agentId);
      this.syncAgents(state);
      return;
    }
    const existing = state.agents.get(agentId);
    const type = asString(body.agent_type) ?? existing?.type ?? 'subagent';
    const tool =
      hookEvent === 'PreToolUse'
        ? asString(body.tool_name)
        : hookEvent === 'PostToolUse'
          ? null
          : (existing?.tool ?? null);
    state.agents.set(agentId, {
      id: agentId,
      type,
      tool,
      since: existing?.since ?? new Date(now).toISOString(),
      lastSeen: now,
    });
    this.syncAgents(state);
  }

  private syncAgents(state: SessionState): void {
    const now = Date.now();
    for (const [id, agent] of state.agents) {
      if (now - agent.lastSeen > AGENT_IDLE_MS) state.agents.delete(id);
    }
    state.info.agents = [...state.agents.values()]
      .sort((a, b) => Date.parse(a.since) - Date.parse(b.since))
      .map(({ lastSeen: _ignored, ...agent }) => agent);
    state.info.activeSubagents = state.info.agents.length;
  }

  private apply(
    state: SessionState,
    hookEvent: string,
    body: Record<string, unknown>,
  ): AgentEvent | null {
    const at = new Date().toISOString();
    const info = state.info;
    switch (hookEvent) {
      case 'SessionStart': {
        const model = asString(body.model);
        if (model) info.model = model;
        state.endedAt = null;
        return { at, kind: 'session-start', label: 'session start', detail: asString(body.source) };
      }
      case 'UserPromptSubmit':
        return { at, kind: 'prompt', label: 'prompt', detail: trim(asString(body.prompt)) };
      case 'PreToolUse': {
        const tool = asString(body.tool_name) ?? 'tool';
        const byAgent = asString(body.agent_id) !== null;
        // A subagent's tool must not overwrite what the session itself is doing.
        if (!byAgent) {
          info.currentTool = tool;
          info.currentToolSince = at;
        }
        return {
          at,
          kind: 'tool-start',
          label: tool,
          detail: toolDetail(tool, body.tool_input),
          agentType: asString(body.agent_type),
        };
      }
      case 'PostToolUse': {
        const tool = asString(body.tool_name) ?? info.currentTool ?? 'tool';
        if (asString(body.agent_id) === null) {
          info.currentTool = null;
          info.currentToolSince = null;
        }
        info.toolCount += 1;
        return {
          at,
          kind: 'tool-end',
          label: tool,
          detail: null,
          agentType: asString(body.agent_type),
        };
      }
      case 'SubagentStart':
        return {
          at,
          kind: 'subagent-start',
          label: asString(body.agent_type) ?? 'subagent',
          detail: null,
          agentType: asString(body.agent_type),
        };
      case 'SubagentStop':
        return {
          at,
          kind: 'subagent-stop',
          label: asString(body.agent_type) ?? 'subagent',
          detail: null,
          agentType: asString(body.agent_type),
        };
      case 'Stop':
        info.currentTool = null;
        info.currentToolSince = null;
        return { at, kind: 'turn-end', label: 'turn end', detail: null };
      case 'SessionEnd':
        info.currentTool = null;
        info.currentToolSince = null;
        state.endedAt = Date.now();
        return { at, kind: 'session-end', label: 'session end', detail: asString(body.source) };
      case 'Notification':
        return {
          at,
          kind: 'notification',
          label: asString(body.notification_type) ?? 'notification',
          detail: trim(asString(body.message)),
        };
      default:
        return null;
    }
  }

  /**
   * Maps each session to a live claude node and prunes dead ones. Must run
   * after every tree update, before attach().
   */
  resolvePids(liveNodes: ProcessNode[]): void {
    const now = Date.now();
    for (const [id, state] of this.sessions) {
      const stale = now - state.lastEventMs > STALE_RETAIN_MS;
      const ended = state.endedAt !== null && now - state.endedAt > ENDED_RETAIN_MS;
      const alive = state.resolvedPid !== null
        && liveNodes.some((n) => n.pid === state.resolvedPid && n.endedAt === null);
      if (ended || (stale && !alive)) this.sessions.delete(id);
    }

    const candidates = liveNodes.filter((n) => n.endedAt === null && n.harnessId === HARNESS_ID);
    const claimed = new Set<number>();
    const unmatched: SessionState[] = [];

    for (const state of this.sessions.values()) {
      state.resolvedPid = null;
      // An ended session lingers until pruning; letting it claim a PID would
      // starve the live session that replaced it on the same process.
      if (state.endedAt !== null) continue;
      const chained = state.pids.find(
        (pid) => !claimed.has(pid) && candidates.some((n) => n.pid === pid),
      );
      if (chained === undefined) {
        unmatched.push(state);
        continue;
      }
      state.resolvedPid = chained;
      claimed.add(chained);
    }

    for (const state of unmatched) {
      if (state.endedAt !== null) continue;
      const free = candidates.filter((n) => !claimed.has(n.pid));
      const only = free.length === 1 ? free[0] : null;
      const byCwd = state.cwd
        ? free.find((n) => n.cwd !== null && samePath(n.cwd, state.cwd as string))
        : undefined;
      // cwd first: a session id invented by anyone able to POST would otherwise
      // claim the single free process just by being earlier in insertion order.
      const target = byCwd ?? only;
      if (!target) continue;
      state.resolvedPid = target.pid;
      claimed.add(target.pid);
    }
  }

  /** Fills node.session for the nodes owned by an active session. */
  attach(nodes: ProcessNode[]): void {
    if (this.sessions.size === 0) return;
    // Agents that stopped reporting must age out even while no event arrives.
    for (const state of this.sessions.values()) this.syncAgents(state);
    const byPid = new Map<number, SessionInfo>();
    for (const state of this.sessions.values()) {
      if (state.resolvedPid !== null && state.endedAt === null) {
        byPid.set(state.resolvedPid, state.info);
      }
    }
    for (const node of nodes) {
      node.session = byPid.get(node.pid) ?? null;
    }
  }

  pidFor(sessionId: string): number | null {
    return this.sessions.get(sessionId)?.resolvedPid ?? null;
  }

  /** Recent events of the most recently active sessions, for connection replay. */
  eventLog(): Record<string, AgentEvent[]> {
    const recent = [...this.sessions]
      .filter(([, state]) => state.events.length > 0)
      .sort((a, b) => b[1].lastEventMs - a[1].lastEventMs)
      .slice(0, REPLAY_SESSIONS);
    const out: Record<string, AgentEvent[]> = {};
    for (const [id, state] of recent) out[id] = state.events.slice(-REPLAY_SIZE);
    return out;
  }

  /**
   * Keeps the registry bounded: sessions already ended or never correlated to a
   * process go first, so a flood of unknown ids cannot evict the live session.
   */
  private evictOne(): void {
    let oldest: [string, SessionState] | null = null;
    let expendable: [string, SessionState] | null = null;
    for (const entry of this.sessions) {
      if (!oldest || entry[1].lastEventMs < oldest[1].lastEventMs) oldest = entry;
      if (entry[1].endedAt !== null || entry[1].resolvedPid === null) {
        if (!expendable || entry[1].lastEventMs < expendable[1].lastEventMs) expendable = entry;
      }
    }
    const victim = expendable ?? oldest;
    if (victim) this.sessions.delete(victim[0]);
  }

  private ensure(sessionId: string, cwd: string | null): SessionState {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      if (cwd) existing.cwd = cwd;
      return existing;
    }
    const state: SessionState = {
      info: {
        sessionId,
        model: null,
        currentTool: null,
        currentToolSince: null,
        activeSubagents: 0,
        agents: [],
        toolCount: 0,
        lastEventAt: null,
      },
      cwd,
      pids: [],
      resolvedPid: null,
      endedAt: null,
      lastEventMs: Date.now(),
      events: [],
      agents: new Map(),
    };
    if (this.sessions.size >= MAX_SESSIONS) this.evictOne();
    this.sessions.set(sessionId, state);
    return state;
  }
}

function toolDetail(tool: string, input: unknown): string | null {
  const args = asRecord(input);
  if (!args) return null;
  if (tool === 'Bash') return trim(asString(args.command));
  if (tool === 'Edit' || tool === 'Write' || tool === 'Read' || tool === 'NotebookEdit') {
    return trim(asString(args.file_path));
  }
  return null;
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string): string => p.replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();
  return norm(a) === norm(b);
}

function trim(text: string | null): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat) return null;
  return flat.length > DETAIL_MAX ? `${flat.slice(0, DETAIL_MAX - 1)}…` : flat;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}
