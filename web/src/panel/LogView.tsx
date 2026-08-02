import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SearchIcon } from 'lucide-react';
import { useI18n } from '@/i18n';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';

interface Props {
  /** null when the process has no wrapper, hence no log stream. */
  lines: string[] | null;
  harnessId: string;
  accentColor?: string;
  header?: ReactNode;
}

export function LogView({ lines, harnessId, accentColor, header }: Props): JSX.Element {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoScroll && logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [lines, autoScroll]);

  const onLogScroll = (): void => {
    const el = logRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
    setAutoScroll(atBottom);
  };

  const filtered = useMemo(() => {
    if (!lines) return null;
    if (!search.trim()) return lines;
    const q = search.toLowerCase();
    return lines.filter((l) => l.toLowerCase().includes(q));
  }, [lines, search]);

  if (filtered === null) {
    return (
      <div className="flex min-h-0 min-w-0 flex-col">
        {header}
        <div className="m-3 rounded-md border border-dashed p-3 text-xs leading-relaxed text-muted-foreground">
          {t('logs.noWrapper')}
          <br />
          {t('logs.noWrapperHint')}{' '}
          <code className="rounded bg-muted px-1">{harnessId}-mon</code> ({t('logs.noWrapperHintOr')}{' '}
          <code className="rounded bg-muted px-1">agmon {harnessId} …</code>).
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {header}
      <div className="flex items-center gap-3 px-3 pt-3 pb-2">
        <div className="relative min-w-0 flex-1">
          <SearchIcon className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-8 pl-8 text-xs"
            placeholder={t('logs.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
          <Switch checked={autoScroll} onCheckedChange={setAutoScroll} />
          {t('logs.autoScroll')}
        </label>
      </div>
      <div
        className="mx-3 mb-3 min-h-0 flex-1 overflow-auto rounded-md border bg-background p-2 font-mono text-[11px] leading-normal break-all whitespace-pre-wrap"
        style={accentColor ? { borderTopColor: accentColor } : undefined}
        ref={logRef}
        onScroll={onLogScroll}
      >
        {filtered.length === 0 && <span className="text-muted-foreground">{t('logs.empty')}</span>}
        {filtered.map((line, i) => (
          <div key={i}>{highlight(line, search)}</div>
        ))}
      </div>
    </div>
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
