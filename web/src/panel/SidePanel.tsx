import { useEffect, useState } from 'react';
import {
  XIcon,
  FolderIcon,
  CopyIcon,
  FolderOpenIcon,
  SquareIcon,
  Columns2Icon,
  DownloadIcon,
  TriangleAlertIcon,
  PlayIcon,
  MessageSquareIcon,
  WrenchIcon,
  CheckIcon,
  ZapIcon,
  BellIcon,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Activity, AgentEvent, HarnessDef, ProcessNode } from '../types';
import { useI18n, type I18n } from '@/i18n';
import { Button } from '@/components/ui/button';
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
import { LogView } from './LogView';

interface Props {
  proc: ProcessNode;
  harness: HarnessDef | undefined;
  /** null when the process has no wrapper, hence no log stream. */
  logLines: string[] | null;
  /** null when no session id could be resolved for the process. */
  events: AgentEvent[] | null;
  onClose: () => void;
  onKill: (pid: number) => void;
  onOpenLogDir: () => void;
  compareProc: ProcessNode | null;
  compareLogLines: string[] | null;
  onCompare: (key: string | null) => void;
}

export function SidePanel({
  proc,
  harness,
  logLines,
  events,
  onClose,
  onKill,
  onOpenLogDir,
  compareProc,
  compareLogLines,
  onCompare,
}: Props): JSX.Element {
  const { t, has } = useI18n();
  const [, forceTick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => forceTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const sparkColor = harness?.color ?? 'var(--muted-foreground)';

  const copyCmd = (): void => {
    void navigator.clipboard.writeText(proc.cmd).then(
      () => toast(t('panel.cmdCopied')),
      () => toast(t('panel.cmdCopyFailed')),
    );
  };

  const sameNode = compareProc != null && compareProc.key === proc.key;
  // Only the selected node's harness arrives as a prop, so the pinned node's
  // color/label are only known when both share the same harness.
  const sameHarness = compareProc != null && compareProc.harnessId === proc.harnessId;
  const compareColor = sameHarness ? harness?.color : undefined;
  const compareLabel = sameHarness ? (harness?.label ?? proc.harnessId) : (compareProc?.harnessId ?? '');

  return (
    <aside className="flex h-full flex-col overflow-hidden border-l bg-card/50">
      <div className="border-b p-3">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-sm font-semibold" style={{ color: harness?.color }}>
            {harness?.label ?? proc.harnessId} · PID {proc.pid}
          </h2>
          <Button variant="ghost" size="icon" className="size-6" onClick={onClose} aria-label={t('panel.close')}>
            <XIcon />
          </Button>
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
          <span>
            {proc.endedAt
              ? t('panel.ended', { time: fmtTime(proc.endedAt) })
              : t('panel.uptime', { value: uptime(proc.startedAt) })}
          </span>
          <span>CPU {proc.cpuPercent != null ? `${proc.cpuPercent.toFixed(1)}%` : '—'}</span>
          <span>RAM {proc.memMB != null ? `${proc.memMB} MB` : '—'}</span>
          <span>PPID {proc.ppid}</span>
          <span className={stateClass(proc.activity.state)}>
            {t(`activity.${proc.activity.state}`)}
          </span>
          <span>
            {t('panel.activeIdle', {
              active: fmtDur(proc.activity.activeMs),
              idle: fmtDur(proc.activity.idleMs),
            })}
          </span>
          {proc.activity.logLinesPerMin != null && (
            <span>{t('panel.linesPerMin', { count: proc.activity.logLinesPerMin })}</span>
          )}
        </div>
        {proc.anomalies.length > 0 && (
          <div className="mt-1 flex items-start gap-1.5 text-[11px] text-amber-500">
            <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
            <span>{proc.anomalies.map((a) => anomalyLabel(a, t, has)).join(' · ')}</span>
          </div>
        )}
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

      {proc.session && (
        <div className="mt-3 shrink-0 px-3">
          <div className="mb-1 text-[10px] tracking-wide text-muted-foreground uppercase">
            {t('session.title')}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
            {proc.session.model && (
              <span className="font-mono" title={t('session.model')}>
                {proc.session.model}
              </span>
            )}
            <span>{t('session.tools', { count: proc.session.toolCount })}</span>
            <span>{t('session.subagents', { count: proc.session.activeSubagents })}</span>
            {proc.session.currentTool && (
              <span className="flex items-center gap-1" style={{ color: harness?.color }}>
                <WrenchIcon className="size-3 shrink-0" />
                {t('session.currentTool', {
                  tool: proc.session.currentTool,
                  elapsed: elapsedSince(proc.session.currentToolSince),
                })}
              </span>
            )}
          </div>
          {events == null || events.length === 0 ? (
            <div className="mt-1 text-[11px] text-muted-foreground">{t('session.noEvents')}</div>
          ) : (
            <div className="mt-1 max-h-40 overflow-auto rounded-md border bg-background">
              {[...events].reverse().map((e, i) => {
                const Icon = EVENT_ICON[e.kind] ?? BellIcon;
                const kindKey = `event.${e.kind}`;
                return (
                  <div
                    key={`${e.at}-${events.length - i}`}
                    className="flex items-baseline gap-1.5 border-b px-2 py-1 text-[11px] last:border-b-0"
                  >
                    <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                      {fmtClock(e.at)}
                    </span>
                    <Icon
                      className="size-3 shrink-0 self-center text-muted-foreground"
                      aria-label={has(kindKey) ? t(kindKey) : e.kind}
                    />
                    <span className="shrink-0">{e.label}</span>
                    {e.detail && (
                      <span className="truncate text-muted-foreground" title={e.detail}>
                        {e.detail}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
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
          {t('panel.copyCmdline')}
        </Button>
        <Button variant="outline" size="sm" onClick={onOpenLogDir}>
          <FolderOpenIcon />
          {t('panel.openLogDir')}
        </Button>
        {proc.logId != null && !sameNode && (
          <Button variant="outline" size="sm" onClick={() => onCompare(proc.key)}>
            <Columns2Icon />
            {t('panel.compare')}
          </Button>
        )}
        {proc.logId != null && (
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/export/${proc.logId}`} download>
              <DownloadIcon />
              {t('panel.export')}
            </a>
          </Button>
        )}
        {proc.endedAt == null && (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" size="sm">
                <SquareIcon />
                {t('panel.kill')}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('dialog.killTitle', { pid: proc.pid })}</AlertDialogTitle>
                <AlertDialogDescription>{t('dialog.killDescription')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('dialog.cancel')}</AlertDialogCancel>
                <AlertDialogAction onClick={() => onKill(proc.pid)}>
                  {t('dialog.confirmKill')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>

      {proc.children.length > 0 && (
        <div className="mt-3 shrink-0 px-3">
          <div className="mb-1 text-[10px] tracking-wide text-muted-foreground uppercase">
            {t('panel.subprocesses', { count: proc.children.length })}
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

      {compareProc == null ? (
        <LogView lines={logLines} harnessId={proc.harnessId} accentColor={harness?.color} />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-2 gap-2">
          <LogView
            lines={compareLogLines}
            harnessId={compareProc.harnessId}
            accentColor={compareColor}
            header={
              <div className="flex items-center justify-between gap-2 px-3 pt-3">
                <span className="truncate text-xs font-medium" style={{ color: compareColor }}>
                  {compareLabel} · PID {compareProc.pid}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-5 shrink-0"
                  onClick={() => onCompare(null)}
                  aria-label={t('panel.unpinCompare')}
                >
                  <XIcon />
                </Button>
              </div>
            }
          />
          <LogView
            lines={logLines}
            harnessId={proc.harnessId}
            accentColor={harness?.color}
            header={
              <div className="px-3 pt-3">
                <span className="truncate text-xs font-medium" style={{ color: harness?.color }}>
                  {harness?.label ?? proc.harnessId} · PID {proc.pid}
                </span>
                {sameNode && (
                  <div className="text-[11px] text-muted-foreground">
                    {t('panel.selectOtherNode')}
                  </div>
                )}
              </div>
            }
          />
        </div>
      )}
    </aside>
  );
}

const EVENT_ICON: Record<string, LucideIcon> = {
  'session-start': PlayIcon,
  prompt: MessageSquareIcon,
  'tool-start': WrenchIcon,
  'tool-end': CheckIcon,
  'subagent-start': ZapIcon,
  'subagent-stop': ZapIcon,
  'turn-end': SquareIcon,
  'session-end': SquareIcon,
  notification: BellIcon,
};

function elapsedSince(iso: string | null): string {
  if (!iso) return '—';
  const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`;
}

function fmtClock(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function stateClass(state: Activity['state']): string {
  if (state === 'active') return 'text-emerald-500';
  if (state === 'idle-long') return 'text-amber-500';
  return 'text-muted-foreground';
}

function anomalyLabel(a: string, t: I18n['t'], has: I18n['has']): string {
  const key = `anomaly.${a}`;
  return has(key) ? t(key) : a;
}

function fmtDur(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h${m}m` : `${m}m`;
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
