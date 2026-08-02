export interface HarnessDef {
  id: string;
  label: string;
  color: string;
  patterns: string[];
}

export interface AgmonConfig {
  pollIntervalMs: number;
  retainEndedMs: number;
  logsDir: string;
  serverPort: number;
  ignorePatterns: string[];
  harnesses: HarnessDef[];
}

/** Raw row parsed from the PowerShell/CIM poll. */
export interface RawProcess {
  pid: number;
  ppid: number;
  name: string;
  cmd: string | null;
  /** ISO-8601 UTC; null when access is denied. */
  created: string | null;
  /** WorkingSetSize in bytes; null when access is denied. */
  mem: number | null;
  /** Kernel + user CPU time in 100ns units; null when access is denied. */
  cpu: number | null;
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

export type ServerMsg = SnapshotMsg | HelloMsg | LogLinesMsg | LogTailMsg;
