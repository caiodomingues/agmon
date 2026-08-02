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
  /** Soma dos intervalos de poll com cpuPercent > 1. */
  activeMs: number;
  /** Soma dos intervalos de poll com cpuPercent <= 1 (processo vivo). */
  idleMs: number;
  /** Linhas de log recebidas nos últimos 60s; null sem wrapper (sem logId). */
  logLinesPerMin: number | null;
}

/** Raw row produced by the per-platform poller. */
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
  /** null em linhas antigas do jsonl, gravadas antes do campo existir. */
  logId: string | null;
}

/** A tracked harness process as sent to the frontend. */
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

/** Buffered tail sent once to each newly connected client. */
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

export type ServerMsg = SnapshotMsg | HelloMsg | LogLinesMsg | LogTailMsg | HistoryMsg | AckMsg;

export type ClientMsg =
  | { type: 'kill'; pid: number }
  /** logId presente e válido → Explorer abre selecionando o arquivo de log. */
  | { type: 'openLogDir'; logId?: string };
