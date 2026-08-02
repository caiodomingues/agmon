import { useMemo, useState } from 'react';
import { ArrowUpDown, Download, FolderOpen, Search } from 'lucide-react';
import type { HarnessDef, HistorySession } from '../types';
import { useI18n } from '@/i18n';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface Props {
  sessions: HistorySession[];
  harnessById: Map<string, HarnessDef>;
  onOpenLog: (logId: string) => void;
}

type SortKey = 'startedAt' | 'duration';
type SortDir = 'asc' | 'desc';

export function HistoryView({ sessions, harnessById, onOpenLog }: Props): JSX.Element {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [sortKey, setSortKey] = useState<SortKey>('startedAt');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  const harnesses = useMemo(() => [...harnessById.values()], [harnessById]);

  const toggleHarness = (id: string): void => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSort = (key: SortKey): void => {
    if (key === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = sessions.filter((s) => {
      if (hidden.has(s.harnessId)) return false;
      if (!q) return true;
      return (
        s.cmd.toLowerCase().includes(q) ||
        (s.cwd?.toLowerCase().includes(q) ?? false) ||
        String(s.pid).includes(q)
      );
    });
    const sign = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const va = sortKey === 'startedAt' ? Date.parse(a.startedAt) : durationMs(a);
      const vb = sortKey === 'startedAt' ? Date.parse(b.startedAt) : durationMs(b);
      return ((va || 0) - (vb || 0)) * sign;
    });
  }, [sessions, query, hidden, sortKey, sortDir]);

  return (
    <div className="h-full overflow-auto px-4 py-3">
      <div className="mx-auto max-w-[1200px]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-[260px]">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('history.filterPlaceholder')}
              className="h-7 pl-8 text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {harnesses.map((h) => {
              const off = hidden.has(h.id);
              return (
                <Badge
                  key={h.id}
                  variant="outline"
                  role="button"
                  tabIndex={0}
                  aria-pressed={!off}
                  onClick={() => toggleHarness(h.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleHarness(h.id);
                    }
                  }}
                  className={cn(
                    'cursor-pointer gap-1.5 font-normal text-muted-foreground select-none',
                    off && 'line-through decoration-1 opacity-40',
                  )}
                >
                  <span className="size-2 rounded-full" style={{ background: h.color }} />
                  {h.label}
                </Badge>
              );
            })}
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="mt-6 rounded-md border border-dashed p-6 text-center text-xs leading-relaxed text-muted-foreground">
            {t('history.empty')}
          </div>
        ) : (
          <table className="mt-4 w-full border-collapse text-xs">
            <thead>
              <tr className="border-b text-left text-[10px] tracking-wide text-muted-foreground uppercase">
                <th className="py-1.5 pr-3 font-medium">{t('history.colHarness')}</th>
                <th className="py-1.5 pr-3 font-medium">{t('history.colPid')}</th>
                <th className="py-1.5 pr-3 font-medium">
                  <SortHeader
                    label={t('history.colStarted')}
                    active={sortKey === 'startedAt'}
                    dir={sortDir}
                    onClick={() => toggleSort('startedAt')}
                  />
                </th>
                <th className="py-1.5 pr-3 font-medium">
                  <SortHeader
                    label={t('history.colDuration')}
                    active={sortKey === 'duration'}
                    dir={sortDir}
                    onClick={() => toggleSort('duration')}
                  />
                </th>
                <th className="py-1.5 pr-3 font-medium">{t('history.colProject')}</th>
                <th className="py-1.5 pr-3 font-medium">{t('history.colCommand')}</th>
                <th className="py-1.5 font-medium">{t('history.colActions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const h = harnessById.get(s.harnessId);
                const logId = s.logId;
                return (
                  <tr key={s.key} className="border-b last:border-b-0 hover:bg-foreground/5">
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      <span className="flex items-center gap-1.5">
                        <span
                          className="size-2 shrink-0 rounded-full"
                          style={{ background: h?.color ?? '#888' }}
                        />
                        {h?.label ?? s.harnessId}
                      </span>
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">{s.pid}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap tabular-nums">{fmtStart(s.startedAt)}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap tabular-nums">{fmtDuration(durationMs(s))}</td>
                    <td className="max-w-[160px] truncate py-1.5 pr-3" title={s.cwd ?? undefined}>
                      {s.cwd ? basename(s.cwd) : '—'}
                    </td>
                    <td className="max-w-[380px] truncate py-1.5 pr-3 font-mono text-[11px] text-muted-foreground" title={s.cmd}>
                      {s.cmd}
                    </td>
                    <td className="py-1.5 whitespace-nowrap">
                      {logId && (
                        <span className="flex items-center gap-0.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5"
                            onClick={() => onOpenLog(logId)}
                            title={t('history.openLog')}
                            aria-label={t('history.openLog')}
                          >
                            <FolderOpen className="size-3.5" />
                          </Button>
                          <a
                            href={'/api/export/' + logId}
                            download
                            title={t('history.exportTitle')}
                            aria-label={t('history.exportAria')}
                            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                          >
                            <Download className="size-3.5" />
                          </a>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function SortHeader({
  label,
  active,
  dir,
  onClick,
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn(
        'flex items-center gap-1 tracking-wide uppercase hover:text-foreground',
        active && 'text-foreground',
      )}
    >
      {label}
      <ArrowUpDown className="size-3" />
    </button>
  );
}

function durationMs(s: HistorySession): number {
  const start = Date.parse(s.startedAt);
  const end = Date.parse(s.endedAt);
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.max(0, end - start);
}

function fmtDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function fmtStart(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toLocaleDateString([], { day: '2-digit', month: '2-digit' })} ${d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

function basename(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}
