export interface HarnessDef {
  id: string;
  label: string;
  color: string;
  patterns: string[];
}

export interface ChildProc {
  pid: number;
  name: string;
  cmd: string;
}

export interface HistorySession {
  key: string;
  pid: number;
  harnessId: string;
  cmd: string;
  startedAt: string;
  endedAt: string;
  cwd: string | null;
}

export interface ProcessNode {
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
  parentKey: string | null;
  logId: string | null;
  cwd: string | null;
  children: ChildProc[];
  /** Up to 90 cpuPercent samples, oldest first (missing sample = 0). */
  cpuHistory: number[];
  /** Up to 90 memMB samples, oldest first (missing sample = 0). */
  memHistory: number[];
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

export interface LogTailMsg {
  type: 'logtail';
  logId: string;
  harness: string;
  lines: string[];
}

export interface HistoryMsg {
  type: 'history';
  sessions: HistorySession[];
}

export interface AckMsg {
  type: 'ack';
  action: 'kill' | 'openLogDir';
  ok: boolean;
  message: string;
}

export type ServerMsg = SnapshotMsg | HelloMsg | LogLinesMsg | LogTailMsg | HistoryMsg | AckMsg;

export type ClientMsg =
  | { type: 'kill'; pid: number }
  /** logId presente e válido → Explorer abre selecionando o arquivo de log. */
  | { type: 'openLogDir'; logId?: string };
