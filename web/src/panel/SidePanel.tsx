import { useEffect, useMemo, useRef, useState } from 'react';
import type { HarnessDef, ProcessNode } from '../types';

interface Props {
  proc: ProcessNode;
  harness: HarnessDef | undefined;
  /** null = processo sem wrapper (não há stream de log). */
  logLines: string[] | null;
  onClose: () => void;
}

export function SidePanel({ proc, harness, logLines, onClose }: Props): JSX.Element {
  const [search, setSearch] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const logRef = useRef<HTMLDivElement>(null);
  const [, forceTick] = useState(0);

  // Re-render every second so the uptime counter ticks.
  useEffect(() => {
    const t = setInterval(() => forceTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (autoScroll && logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logLines, autoScroll]);

  const onLogScroll = (): void => {
    const el = logRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
    setAutoScroll(atBottom);
  };

  const filtered = useMemo(() => {
    if (!logLines) return null;
    if (!search.trim()) return logLines;
    const q = search.toLowerCase();
    return logLines.filter((l) => l.toLowerCase().includes(q));
  }, [logLines, search]);

  return (
    <aside className="side-panel">
      <div className="panel-header">
        <button className="panel-close" onClick={onClose} title="fechar">✕</button>
        <h2 style={{ color: harness?.color }}>
          {harness?.label ?? proc.harnessId} · PID {proc.pid}
        </h2>
        <div className="stats">
          <span>{proc.endedAt ? `finalizado ${fmtTime(proc.endedAt)}` : `uptime ${uptime(proc.startedAt)}`}</span>
          <span>CPU {proc.cpuPercent != null ? `${proc.cpuPercent.toFixed(1)}%` : '—'}</span>
          <span>RAM {proc.memMB != null ? `${proc.memMB} MB` : '—'}</span>
          <span>PPID {proc.ppid}</span>
        </div>
      </div>

      <div className="cmdline">{proc.cmd}</div>

      {filtered === null ? (
        <div className="no-logs">
          Sem logs para este processo — ele foi iniciado fora do wrapper.
          <br />
          Para capturar logs, inicie com <code>{proc.harnessId}-mon</code> (ou <code>agmon {proc.harnessId} …</code>).
        </div>
      ) : (
        <>
          <div className="log-tools">
            <input
              type="text"
              placeholder="buscar nos logs…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <label>
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
              />
              auto-scroll
            </label>
          </div>
          <div className="log-view" ref={logRef} onScroll={onLogScroll}>
            {filtered.length === 0 && <span style={{ color: '#6b7280' }}>(sem linhas ainda)</span>}
            {filtered.map((line, i) => (
              <div className="log-line" key={i}>{highlight(line, search)}</div>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}

function highlight(line: string, search: string): JSX.Element | string {
  const q = search.trim();
  if (!q) return line;
  const idx = line.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return line;
  return (
    <>
      {line.slice(0, idx)}
      <mark>{line.slice(idx, idx + q.length)}</mark>
      {line.slice(idx + q.length)}
    </>
  );
}

function uptime(startedAt: string | null): string {
  if (!startedAt) return '—';
  const s = Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}h${m}m` : m > 0 ? `${m}m${sec}s` : `${sec}s`;
}

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString();
}
