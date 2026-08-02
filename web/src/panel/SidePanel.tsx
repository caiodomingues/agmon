import { useEffect, useMemo, useRef, useState } from 'react';
import { XIcon, SearchIcon } from 'lucide-react';
import type { HarnessDef, ProcessNode } from '../types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';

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

  // Re-render a cada segundo para o uptime andar.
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
    <aside className="flex h-full flex-col overflow-hidden border-l bg-card/50">
      <div className="border-b p-3">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-sm font-semibold" style={{ color: harness?.color }}>
            {harness?.label ?? proc.harnessId} · PID {proc.pid}
          </h2>
          <Button variant="ghost" size="icon" className="size-6" onClick={onClose}>
            <XIcon />
          </Button>
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          <span>{proc.endedAt ? `finalizado ${fmtTime(proc.endedAt)}` : `uptime ${uptime(proc.startedAt)}`}</span>
          <span>CPU {proc.cpuPercent != null ? `${proc.cpuPercent.toFixed(1)}%` : '—'}</span>
          <span>RAM {proc.memMB != null ? `${proc.memMB} MB` : '—'}</span>
          <span>PPID {proc.ppid}</span>
        </div>
      </div>

      <div className="mx-3 mt-3 max-h-24 shrink-0 overflow-auto rounded-md border bg-background p-2 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap text-muted-foreground">
        {proc.cmd}
      </div>

      {filtered === null ? (
        <div className="m-3 rounded-md border border-dashed p-3 text-xs leading-relaxed text-muted-foreground">
          Sem logs para este processo — ele foi iniciado fora do wrapper.
          <br />
          Para capturar logs, inicie com{' '}
          <code className="rounded bg-muted px-1">{proc.harnessId}-mon</code> (ou{' '}
          <code className="rounded bg-muted px-1">agmon {proc.harnessId} …</code>).
        </div>
      ) : (
        <>
          <div className="flex items-center gap-3 px-3 pt-3 pb-2">
            <div className="relative flex-1">
              <SearchIcon className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-8 pl-8 text-xs"
                placeholder="buscar nos logs…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <label className="flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
              <Switch checked={autoScroll} onCheckedChange={setAutoScroll} />
              auto-scroll
            </label>
          </div>
          <div
            className="mx-3 mb-3 flex-1 overflow-auto rounded-md border bg-background p-2 font-mono text-[11px] leading-normal break-all whitespace-pre-wrap"
            ref={logRef}
            onScroll={onLogScroll}
          >
            {filtered.length === 0 && (
              <span className="text-muted-foreground">(sem linhas ainda)</span>
            )}
            {filtered.map((line, i) => (
              <div key={i}>{highlight(line, search)}</div>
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
      <mark className="rounded-xs bg-amber-500 text-background">{line.slice(idx, idx + q.length)}</mark>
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
