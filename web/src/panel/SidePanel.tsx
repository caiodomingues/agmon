import { useEffect, useMemo, useRef, useState } from 'react';
import { XIcon, SearchIcon, FolderIcon, CopyIcon, FolderOpenIcon, SquareIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { HarnessDef, ProcessNode } from '../types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Sparkline } from './Sparkline';

interface Props {
  proc: ProcessNode;
  harness: HarnessDef | undefined;
  /** null = processo sem wrapper (não há stream de log). */
  logLines: string[] | null;
  onClose: () => void;
  onKill: (pid: number) => void;
  onOpenLogDir: () => void;
}

export function SidePanel({ proc, harness, logLines, onClose, onKill, onOpenLogDir }: Props): JSX.Element {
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

  const sparkColor = harness?.color ?? 'var(--muted-foreground)';

  const copyCmd = (): void => {
    void navigator.clipboard.writeText(proc.cmd).then(
      () => toast('linha de comando copiada'),
      () => toast('não foi possível copiar a linha de comando'),
    );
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
          <Button variant="ghost" size="icon" className="size-6" onClick={onClose} aria-label="fechar painel">
            <XIcon />
          </Button>
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
          <span>{proc.endedAt ? `finalizado ${fmtTime(proc.endedAt)}` : `uptime ${uptime(proc.startedAt)}`}</span>
          <span>CPU {proc.cpuPercent != null ? `${proc.cpuPercent.toFixed(1)}%` : '—'}</span>
          <span>RAM {proc.memMB != null ? `${proc.memMB} MB` : '—'}</span>
          <span>PPID {proc.ppid}</span>
        </div>
      </div>

      {proc.cwd && (
        <div
          className="mx-3 mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground"
          title={proc.cwd}
        >
          <FolderIcon className="size-3.5 shrink-0" />
          <span className="truncate font-mono">{proc.cwd}</span>
        </div>
      )}

      <div className="mx-3 mt-2 max-h-24 shrink-0 overflow-auto rounded-md border bg-background p-2 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap text-muted-foreground">
        {proc.cmd}
      </div>

      <div className="mt-3 flex shrink-0 gap-4 px-3">
        <Sparkline
          label="CPU"
          values={proc.cpuHistory}
          current={proc.cpuPercent != null ? `${proc.cpuPercent.toFixed(1)}%` : '—'}
          color={sparkColor}
        />
        <Sparkline
          label="RAM"
          values={proc.memHistory}
          current={proc.memMB != null ? `${proc.memMB} MB` : '—'}
          color={sparkColor}
        />
      </div>

      <div className="mt-3 flex shrink-0 flex-wrap gap-2 px-3">
        <Button variant="outline" size="sm" onClick={copyCmd}>
          <CopyIcon />
          copiar cmdline
        </Button>
        <Button variant="outline" size="sm" onClick={onOpenLogDir}>
          <FolderOpenIcon />
          abrir pasta de logs
        </Button>
        {proc.endedAt == null && (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" size="sm">
                <SquareIcon />
                encerrar
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Encerrar PID {proc.pid}?</AlertDialogTitle>
                <AlertDialogDescription>
                  Isso encerra a árvore inteira do processo (taskkill /T /F): o harness e todos
                  os subprocessos filhos morrem imediatamente, sem chance de salvar estado.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>cancelar</AlertDialogCancel>
                <AlertDialogAction onClick={() => onKill(proc.pid)}>encerrar</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>

      {proc.children.length > 0 && (
        <div className="mt-3 shrink-0 px-3">
          <div className="mb-1 text-[10px] tracking-wide text-muted-foreground uppercase">
            subprocessos ({proc.children.length})
          </div>
          <div className="max-h-32 overflow-auto rounded-md border bg-background">
            {proc.children.map((c) => (
              <div key={c.pid} className="border-b px-2 py-1 font-mono text-[11px] last:border-b-0">
                <div className="flex items-baseline gap-2">
                  <span className="truncate">{c.name}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">{c.pid}</span>
                </div>
                <div className="truncate text-muted-foreground" title={c.cmd}>
                  {c.cmd}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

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
