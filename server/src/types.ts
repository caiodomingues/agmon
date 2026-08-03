export interface HarnessDef {
  id: string;
  label: string;
  color: string;
  patterns: string[];
}

export interface ActivityConfig {
  idleMinutes: number;
  ramGrowthSamples: number;
}

export interface AgmonConfig {
  pollIntervalMs: number;
  retainEndedMs: number;
  logsDir: string;
  serverPort: number;
  ignorePatterns: string[];
  harnesses: HarnessDef[];
  activity?: Partial<ActivityConfig>;
}

export type ActivityState = 'active' | 'idle' | 'idle-long';

export interface Activity {
  state: ActivityState;
  /** Summed poll intervals with cpuPercent above the idle threshold. */
  activeMs: number;
  /** Summed poll intervals at or below the idle threshold, while alive. */
  idleMs: number;
  /** Log lines in the last 60s; null when the process has no wrapper log. */
  logLinesPerMin: number | null;
}

export interface RawProcess {
  pid: number;
  ppid: number;
  name: string;
  cmd: string | null;
  /** ISO-8601 UTC; null when unreadable. */
  created: string | null;
  /** Resident memory in bytes; null when unreadable. */
  mem: number | null;
  /** Accumulated kernel + user CPU time in milliseconds; null when unreadable. */
  cpuMs: number | null;
}

/** A live non-harness descendant of a tracked harness node. */
export interface ChildProc {
  pid: number;
  name: string;
  cmd: string;
}

/** A finished session, persisted in data/history.jsonl. */
export interface HistorySession {
  key: string;
  pid: number;
  harnessId: string;
  cmd: string;
  startedAt: string;
  endedAt: string;
  cwd: string | null;
  /** null on jsonl rows written before this field existed. */
  logId: string | null;
}

/** A subagent currently working under a session. */
export interface ActiveAgent {
  id: string;
  /** 'general-purpose', 'workflow-subagent', a custom agent name, … */
  type: string;
  tool: string | null;
  since: string;
}

/** Live state of a Claude Code session, fed by its hooks. */
export interface SessionInfo {
  sessionId: string;
  model: string | null;
  currentTool: string | null;
  currentToolSince: string | null;
  activeSubagents: number;
  agents: ActiveAgent[];
  toolCount: number;
  lastEventAt: string | null;
}

export interface AgentEvent {
  at: string;
  /**
   * 'session-start' | 'prompt' | 'tool-start' | 'tool-end' | 'subagent-start'
   * | 'subagent-stop' | 'turn-end' | 'session-end' | 'notification'
   */
  kind: string;
  label: string;
  detail: string | null;
  /** Set when the event came from a subagent rather than the session itself. */
  agentType?: string | null;
}

export interface ProcessNode {
  /** Stable key across polls: `${pid}:${created}` (PIDs are reused by Windows). */
  key: string;
  pid: number;
  ppid: number;
  name: string;
  cmd: string;
  harnessId: string;
  startedAt: string | null;
  endedAt: string | null;
  cpuPercent: number | null;
  memMB: number | null;
  /** Key of the nearest harness ancestor, or null for roots. */
  parentKey: string | null;
  /** Log stream id when the process was started via an agmon wrapper. */
  logId: string | null;
  /** Working dir recorded by the wrapper; null when started without one. */
  cwd: string | null;
  children: ChildProc[];
  /** Up to 90 cpuPercent samples, oldest first (missing sample = 0). */
  cpuHistory: number[];
  /** Up to 90 memMB samples, oldest first (missing sample = 0). */
  memHistory: number[];
  activity: Activity;
  /** 'cpu-idle' | 'ram-growth' */
  anomalies: string[];
  /** Session state when hooks matched this process; null otherwise. */
  session: SessionInfo | null;
}

export interface SnapshotMsg {
  type: 'snapshot';
  now: string;
  processes: ProcessNode[];
}

export interface HelloMsg {
  type: 'hello';
  config: { harnesses: HarnessDef[]; retainEndedMs: number };
}

export interface LogLinesMsg {
  type: 'log';
  logId: string;
  harness: string;
  lines: string[];
}

/** Buffered tail, sent once per connection. */
export interface LogTailMsg {
  type: 'logtail';
  logId: string;
  harness: string;
  lines: string[];
}

/** Finished sessions of the last 24h, sent once per connection. */
export interface HistoryMsg {
  type: 'history';
  sessions: HistorySession[];
}

/** Result of a client action, sent only to the socket that asked. */
export interface AckMsg {
  type: 'ack';
  action: 'kill' | 'openLogDir';
  ok: boolean;
  /** Stable identifier for the outcome; the client maps it to a localized string. */
  code: string;
  params?: Record<string, string | number>;
  /** English fallback, rendered as-is by clients without translations. */
  message: string;
}

/** A single hook event, pushed as it is ingested. */
export interface EventMsg {
  type: 'event';
  sessionId: string;
  pid: number | null;
  event: AgentEvent;
}

/** Buffered events of the active sessions, sent once per connection. */
export interface EventLogMsg {
  type: 'eventlog';
  sessions: Record<string, AgentEvent[]>;
}

export type ServerMsg =
  | SnapshotMsg
  | HelloMsg
  | LogLinesMsg
  | LogTailMsg
  | HistoryMsg
  | AckMsg
  | EventMsg
  | EventLogMsg;

export type ClientMsg =
  | { type: 'kill'; pid: number }
  /** With a valid logId the file manager opens with the log file selected. */
  | { type: 'openLogDir'; logId?: string };
