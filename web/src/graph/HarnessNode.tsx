import { memo, type CSSProperties } from 'react';
import { Handle, Position } from 'reactflow';
import type { NodeProps } from 'reactflow';
import { TriangleAlert, Wrench, Zap } from 'lucide-react';
import type { ActivityState, HarnessDef, ProcessNode } from '../types';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

export interface HarnessNodeData {
  proc: ProcessNode;
  harness: HarnessDef | undefined;
  selected: boolean;
  isNew: boolean;
}

const STATE_DOT: Record<ActivityState, string> = {
  active: 'bg-emerald-500',
  idle: 'bg-zinc-500',
  'idle-long': 'bg-amber-500',
};

const SPARK_W = 56;
const SPARK_H = 14;
const SPARK_POINTS = 30;

function sparkPoints(history: number[]): string {
  const pts = history.slice(-SPARK_POINTS);
  if (pts.length === 1) pts.unshift(pts[0]!);
  const max = Math.max(...pts, 1);
  const stepX = SPARK_W / (pts.length - 1);
  return pts.map((v, i) => `${(i * stepX).toFixed(1)},${(SPARK_H - (v / max) * SPARK_H).toFixed(1)}`).join(' ');
}

function fmtMinutes(ms: number): string {
  return `${Math.floor(ms / 60000)}m`;
}

/** 'claude-opus-4-20250514' -> 'opus-4'. */
export function shortModel(model: string | null): string | null {
  if (!model) return null;
  const short = model.replace(/^claude-/, '').replace(/-\d{6,}$/, '');
  return short.length > 0 ? short : model;
}

export const HarnessNode = memo(function HarnessNode({ data }: NodeProps<HarnessNodeData>): JSX.Element {
  const { t, has } = useI18n();
  const { proc, harness, selected, isNew } = data;
  const showSpark = !proc.endedAt && proc.cpuHistory.length > 0;
  const cwdName = proc.cwd ? (proc.cwd.split(/[\\/]/).filter(Boolean).pop() ?? proc.cwd) : null;
  const alive = !proc.endedAt;
  const state = proc.activity.state;
  const anomalies = alive ? proc.anomalies : [];
  const session = proc.session;
  const model = shortModel(session?.model ?? null);

  return (
    <div
      className={cn(
        'min-w-[190px] max-w-[260px] cursor-pointer rounded-lg border bg-card px-2.5 py-2 transition-opacity duration-300',
        'border-l-4',
        selected && 'ring-2 ring-[var(--harness-color)]',
        proc.endedAt && 'opacity-35',
        isNew && 'hnode-new',
      )}
      style={{
        '--harness-color': harness?.color ?? '#888',
        borderLeftColor: harness?.color ?? '#888',
      } as CSSProperties}
    >
      <Handle type="target" position={Position.Top} className="opacity-0" />
      <div className="flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: harness?.color }}>
        {harness?.label ?? proc.harnessId}
        {anomalies.length > 0 && (
          <span
            className="flex shrink-0 items-center"
            title={anomalies
              .map((a) => {
                const key = `anomaly.${a}`;
                return has(key) ? t(key) : a;
              })
              .join(', ')}
          >
            <TriangleAlert className="size-3 text-amber-500" />
          </span>
        )}
        {alive && (
          <span
            className={cn(
              'ml-auto size-[7px] rounded-full',
              STATE_DOT[state],
              state === 'active' && 'motion-safe:animate-pulse',
            )}
            title={t('graph.activityDot', {
              state: t(`activity.${state}`),
              duration: fmtMinutes(proc.activity.activeMs),
            })}
          />
        )}
        <span
          className={cn(
            'size-[7px] rounded-full',
            alive ? 'ml-1' : 'ml-auto',
            proc.logId ? 'bg-emerald-500' : 'bg-muted-foreground/40',
          )}
          title={proc.logId ? t('graph.logsAvailable') : t('graph.noLogs')}
        />
      </div>
      <div className="mt-1 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground tabular-nums">
        <span>PID {proc.pid}</span>
        {proc.cpuPercent != null && <span>{proc.cpuPercent.toFixed(1)}% CPU</span>}
        {proc.memMB != null && <span>{proc.memMB} MB</span>}
        {proc.endedAt && <span>{t('graph.ended')}</span>}
        {showSpark && (
          <svg width={SPARK_W} height={SPARK_H} viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} className="ml-auto self-center">
            <polyline
              points={sparkPoints(proc.cpuHistory)}
              fill="none"
              stroke={harness?.color ?? '#888'}
              strokeWidth={1}
              strokeLinejoin="round"
            />
          </svg>
        )}
      </div>
      {cwdName && (
        <div className="mt-0.5 truncate text-[10px] text-muted-foreground" title={proc.cwd ?? undefined}>
          {cwdName}
        </div>
      )}
      {session && (
        // Fixed slot heights: the model / tool lines appear and vanish as events
        // arrive, and reflowing the node would shift the whole graph layout.
        <>
          <div className="mt-1 flex min-h-[13px] items-center gap-1.5">
            {model && (
              <span className="truncate font-mono text-[10px] text-muted-foreground" title={session.model ?? undefined}>
                {model}
              </span>
            )}
            {session.activeSubagents > 0 && (
              <span
                className="ml-auto flex shrink-0 items-center gap-0.5 rounded-sm bg-muted px-1 text-[10px] tabular-nums motion-safe:animate-pulse"
                style={{ color: harness?.color }}
                title={t('session.subagents', { count: session.activeSubagents })}
              >
                <Zap className="size-2.5" />
                {session.activeSubagents}
              </span>
            )}
          </div>
          <div className="flex min-h-[13px] items-center gap-1 text-[10px]" style={{ color: harness?.color }}>
            {session.currentTool && (
              <>
                <Wrench className="size-2.5 shrink-0" />
                <span className="truncate">{session.currentTool}</span>
              </>
            )}
          </div>
        </>
      )}
      <Handle type="source" position={Position.Bottom} className="opacity-0" />
    </div>
  );
});
