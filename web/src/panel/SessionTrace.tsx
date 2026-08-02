import { useEffect, useRef, useState } from 'react';
import {
  BellIcon,
  MessageSquareIcon,
  PlayIcon,
  SquareIcon,
  WrenchIcon,
  ZapIcon,
  type LucideIcon,
} from 'lucide-react';
import type { AgentEvent } from '../types';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

interface Props {
  events: AgentEvent[];
  accentColor?: string;
}

interface Row {
  key: string;
  kind: string;
  label: string;
  detail: string | null;
  at: string;
  depth: number;
  durationMs: number | null;
  turnHeader: boolean;
}

const ROW_ICON: Record<string, LucideIcon> = {
  'session-start': PlayIcon,
  prompt: MessageSquareIcon,
  'tool-start': WrenchIcon,
  'subagent-start': ZapIcon,
  'subagent-stop': ZapIcon,
  'turn-end': SquareIcon,
  'session-end': SquareIcon,
  notification: BellIcon,
};

export function SessionTrace({ events, accentColor }: Props): JSX.Element {
  const { t, has } = useI18n();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);

  useEffect(() => {
    if (follow && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [events, follow]);

  const onScroll = (): void => {
    const el = scrollRef.current;
    if (!el) return;
    setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 30);
  };

  const { rows, maxDur } = buildRows(events);

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      className="mt-1 max-h-56 overflow-auto rounded-md border bg-background"
    >
      {rows.map((row) => {
        const Icon = ROW_ICON[row.kind] ?? BellIcon;
        const kindKey = `event.${row.kind}`;
        if (row.turnHeader) {
          return (
            <div
              key={row.key}
              className="flex items-baseline gap-1.5 border-t border-b bg-card/60 px-2 py-1 text-[11px] first:border-t-0"
            >
              <span className="shrink-0 font-mono text-muted-foreground tabular-nums">{fmtClock(row.at)}</span>
              <Icon className="size-3 shrink-0 self-center text-emerald-500" aria-label={has(kindKey) ? t(kindKey) : row.kind} />
              <span className="truncate font-medium" title={row.detail ?? undefined}>
                {row.detail ?? row.label}
              </span>
            </div>
          );
        }
        const isSubagent = row.kind.startsWith('subagent');
        return (
          <div
            key={row.key}
            className="flex items-baseline gap-1.5 px-2 py-0.5 text-[11px]"
            style={{ paddingLeft: `${8 + row.depth * 14}px` }}
          >
            <span className="shrink-0 font-mono text-[10px] text-muted-foreground/70 tabular-nums">
              {fmtClock(row.at)}
            </span>
            <Icon
              className={cn('size-3 shrink-0 self-center', isSubagent ? 'text-amber-500' : 'text-muted-foreground')}
              aria-label={has(kindKey) ? t(kindKey) : row.kind}
            />
            <span className="shrink-0" style={row.kind === 'tool-start' ? { color: accentColor } : undefined}>
              {row.label}
            </span>
            {row.detail && (
              <span className="truncate text-muted-foreground" title={row.detail}>
                {row.detail}
              </span>
            )}
            {row.durationMs != null && (
              <span className="ml-auto flex shrink-0 items-center gap-1 pl-2">
                <span
                  className="h-[3px] rounded-full opacity-60"
                  style={{
                    width: `${Math.max(3, (row.durationMs / maxDur) * 40)}px`,
                    background: accentColor ?? 'currentColor',
                  }}
                />
                <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                  {fmtDuration(row.durationMs)}
                </span>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * tool-end rows collapse into a duration on the matching tool-start row, and
 * subagent start/stop pairs indent everything between them.
 */
function buildRows(events: AgentEvent[]): { rows: Row[]; maxDur: number } {
  const rows: Row[] = [];
  const openTools = new Map<string, number[]>();
  let depth = 0;
  let maxDur = 1;

  events.forEach((e, i) => {
    const key = `${e.at}-${i}`;
    switch (e.kind) {
      case 'prompt':
        depth = 0;
        rows.push({ ...e, key, depth: 0, durationMs: null, turnHeader: true });
        break;
      case 'tool-start': {
        const row: Row = { ...e, key, depth, durationMs: null, turnHeader: false };
        rows.push(row);
        const stack = openTools.get(e.label) ?? [];
        stack.push(rows.length - 1);
        openTools.set(e.label, stack);
        break;
      }
      case 'tool-end': {
        const stack = openTools.get(e.label);
        const idx = stack?.pop();
        if (idx !== undefined) {
          const dur = Math.max(0, Date.parse(e.at) - Date.parse(rows[idx].at));
          rows[idx].durationMs = dur;
          if (dur > maxDur) maxDur = dur;
        }
        break;
      }
      case 'subagent-start':
        rows.push({ ...e, key, depth, durationMs: null, turnHeader: false });
        depth = Math.min(depth + 1, 4);
        break;
      case 'subagent-stop':
        depth = Math.max(0, depth - 1);
        rows.push({ ...e, key, depth, durationMs: null, turnHeader: false });
        break;
      case 'turn-end':
      case 'session-end':
        depth = 0;
        rows.push({ ...e, key, depth: 0, durationMs: null, turnHeader: false });
        break;
      default:
        rows.push({ ...e, key, depth, durationMs: null, turnHeader: false });
    }
  });

  return { rows, maxDur };
}

function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m${s}s`;
}

function fmtClock(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
