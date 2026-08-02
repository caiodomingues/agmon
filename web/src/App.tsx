import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ImperativePanelHandle } from 'react-resizable-panels';
import { Star, StarOff } from 'lucide-react';
import { toast } from 'sonner';
import { connectWs, type WsHandle } from './ws';
import type {
  AgentEvent,
  ClientMsg,
  HarnessDef,
  HistorySession,
  ProcessNode,
  ServerMsg,
} from './types';
import { ProcessGraph, type SessionExtras } from './graph/ProcessGraph';
import { SidePanel } from './panel/SidePanel';
import { Timeline } from './timeline/Timeline';
import { HistoryView } from './history/HistoryView';
import { TopBar } from '@/components/TopBar';
import { useI18n, type I18n } from '@/i18n';
import { Badge } from '@/components/ui/badge';
import { Toaster } from '@/components/ui/sonner';
import { cn } from '@/lib/utils';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable';

const MAX_LOG_LINES = 2000;
const MAX_EVENTS_PER_SESSION = 100;
const THEME_KEY = 'agmon-theme';
const MUTE_KEY = 'agmon-mute';
const PINNED_KEY = 'agmon-pinned-projects';

type Theme = 'light' | 'dark';
type View = 'dashboard' | 'history';

function basename(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function initialPinned(): string[] {
  try {
    const raw = localStorage.getItem(PINNED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function initialTheme(): Theme {
  return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
}

function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

// Applied at module load so the first paint already matches the stored theme.
const bootTheme = initialTheme();
applyTheme(bootTheme);

export default function App(): JSX.Element {
  const i18n = useI18n();
  const [connected, setConnected] = useState(false);
  const [harnesses, setHarnesses] = useState<HarnessDef[]>([]);
  const [processes, setProcesses] = useState<ProcessNode[]>([]);
  const [history, setHistory] = useState<HistorySession[]>([]);
  const [logs, setLogs] = useState<Record<string, string[]>>({});
  const [events, setEvents] = useState<Record<string, AgentEvent[]>>({});
  // Keeps the event feed reachable for processes whose snapshot has no session yet.
  const [pidToSession, setPidToSession] = useState<Record<number, string>>({});
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [hiddenHarnesses, setHiddenHarnesses] = useState<Set<string>>(new Set());
  const [onlyAlive, setOnlyAlive] = useState(false);
  const [query, setQuery] = useState('');
  const [muted, setMuted] = useState(() => localStorage.getItem(MUTE_KEY) === 'true');
  const [theme, setTheme] = useState<Theme>(bootTheme);
  const [view, setView] = useState<View>('dashboard');
  const [compareKey, setCompareKey] = useState<string | null>(null);
  const [pinnedProjects, setPinnedProjects] = useState<string[]>(initialPinned);
  const [selectedProjects, setSelectedProjects] = useState<Set<string>>(new Set());

  const searchRef = useRef<HTMLInputElement>(null);
  const notifiedAnomalies = useRef<Set<string>>(new Set());
  const firstSeen = useRef(new Map<string, number>());
  const sidePanelRef = useRef<ImperativePanelHandle>(null);
  const timelinePanelRef = useRef<ImperativePanelHandle>(null);
  const wsRef = useRef<WsHandle | null>(null);
  const mutedRef = useRef(muted);
  // Read through a ref so a language switch does not re-create the socket handler.
  const i18nRef = useRef<I18n>(i18n);
  const labelsRef = useRef(new Map<string, string>());
  const prevAlive = useRef<Set<string> | null>(null);

  useEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    i18nRef.current = i18n;
  }, [i18n]);

  const toggleTheme = useCallback((): void => {
    setTheme((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      localStorage.setItem(THEME_KEY, next);
      return next;
    });
  }, []);

  const toggleMute = useCallback((): void => {
    setMuted((prev) => {
      localStorage.setItem(MUTE_KEY, String(!prev));
      return !prev;
    });
  }, []);

  const toggleHarness = useCallback((id: string): void => {
    setHiddenHarnesses((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const send = useCallback((msg: ClientMsg): void => {
    if (!wsRef.current?.send(msg)) {
      toast.error(i18nRef.current.t('toasts.disconnected'));
    }
  }, []);

  const onMessage = useCallback((msg: ServerMsg) => {
    switch (msg.type) {
      case 'hello':
        setHarnesses(msg.config.harnesses);
        labelsRef.current = new Map(msg.config.harnesses.map((h) => [h.id, h.label]));
        break;
      case 'history':
        setHistory(msg.sessions);
        break;
      case 'ack': {
        const { t, has } = i18nRef.current;
        const key = `ack.${msg.code}`;
        const text = has(key) ? t(key, msg.params) : msg.message;
        if (msg.ok) toast.success(text);
        else toast.error(text);
        break;
      }
      case 'snapshot': {
        const now = Date.now();
        for (const p of msg.processes) {
          if (!firstSeen.current.has(p.key)) firstSeen.current.set(p.key, now);
        }
        const present = new Set(msg.processes.map((p) => p.key));
        for (const key of firstSeen.current.keys()) {
          if (!present.has(key)) firstSeen.current.delete(key);
        }

        const { t, has } = i18nRef.current;
        const alive = new Set(msg.processes.filter((p) => p.endedAt === null).map((p) => p.key));
        const before = prevAlive.current;
        if (before && !mutedRef.current) {
          for (const p of msg.processes) {
            const label = labelsRef.current.get(p.harnessId) ?? p.harnessId;
            if (p.endedAt === null && !before.has(p.key)) {
              toast(t('toasts.started', { harness: label, pid: p.pid }));
            } else if (p.endedAt !== null && before.has(p.key)) {
              toast(t('toasts.ended', { harness: label, pid: p.pid }));
            }
          }
        }
        prevAlive.current = alive;

        const current = new Set<string>();
        for (const p of msg.processes) {
          if (p.endedAt !== null) continue;
          for (const anomaly of p.anomalies) {
            const id = `${p.key}|${anomaly}`;
            current.add(id);
            if (notifiedAnomalies.current.has(id)) continue;
            notifiedAnomalies.current.add(id);
            if (mutedRef.current) continue;
            const label = labelsRef.current.get(p.harnessId) ?? p.harnessId;
            const detailKey = `anomaly.${anomaly}.detail`;
            toast.warning(
              t('toasts.anomaly', {
                harness: label,
                pid: p.pid,
                detail: has(detailKey) ? t(detailKey) : anomaly,
              }),
            );
          }
        }
        for (const id of notifiedAnomalies.current) {
          if (!current.has(id)) notifiedAnomalies.current.delete(id);
        }

        setProcesses(msg.processes);
        break;
      }
      case 'logtail':
        setLogs((prev) => ({ ...prev, [msg.logId]: msg.lines.slice(-MAX_LOG_LINES) }));
        break;
      case 'log':
        setLogs((prev) => {
          const merged = [...(prev[msg.logId] ?? []), ...msg.lines];
          return { ...prev, [msg.logId]: merged.slice(-MAX_LOG_LINES) };
        });
        break;
      case 'eventlog':
        setEvents(msg.sessions);
        break;
      case 'event': {
        const { sessionId, pid, event } = msg;
        setEvents((prev) => {
          const merged = [...(prev[sessionId] ?? []), event];
          return { ...prev, [sessionId]: merged.slice(-MAX_EVENTS_PER_SESSION) };
        });
        if (pid != null) {
          setPidToSession((prev) => (prev[pid] === sessionId ? prev : { ...prev, [pid]: sessionId }));
        }
        break;
      }
    }
  }, []);

  useEffect(() => {
    const handle = connectWs(onMessage, setConnected);
    wsRef.current = handle;
    return () => {
      handle.close();
      wsRef.current = null;
    };
  }, [onMessage]);

  const harnessById = useMemo(
    () => new Map(harnesses.map((h) => [h.id, h])),
    [harnesses],
  );

  const sessionExtras = useMemo(() => {
    const out: Record<string, SessionExtras> = {};
    for (const [sid, evs] of Object.entries(events)) {
      out[sid] = { kinds: evs.slice(-16).map((e) => e.kind), loop: detectLoop(evs) };
    }
    return out;
  }, [events]);

  const projects = useMemo(() => {
    const set = new Set<string>();
    for (const p of processes) {
      if (p.cwd) set.add(p.cwd);
    }
    for (const p of pinnedProjects) set.add(p);
    const pinned = new Set(pinnedProjects);
    return [...set].sort((a, b) => {
      const pa = pinned.has(a) ? 0 : 1;
      const pb = pinned.has(b) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return basename(a).localeCompare(basename(b));
    });
  }, [processes, pinnedProjects]);

  const togglePin = useCallback((path: string): void => {
    setPinnedProjects((prev) => {
      const next = prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path];
      localStorage.setItem(PINNED_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const toggleProject = useCallback((path: string): void => {
    setSelectedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const visibleProcesses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return processes.filter((p) => {
      if (hiddenHarnesses.has(p.harnessId)) return false;
      if (onlyAlive && p.endedAt !== null) return false;
      if (selectedProjects.size > 0 && !(p.cwd && selectedProjects.has(p.cwd))) return false;
      if (!q) return true;
      return (
        String(p.pid).includes(q) ||
        p.cmd.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.cwd?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [processes, hiddenHarnesses, onlyAlive, query, selectedProjects]);

  const selected = processes.find((p) => p.key === selectedKey) ?? null;
  const selectedSessionId = selected
    ? selected.session?.sessionId ?? pidToSession[selected.pid] ?? null
    : null;
  const selectedEvents = selectedSessionId ? events[selectedSessionId] ?? [] : null;

  const compareProc =
    compareKey && compareKey !== selectedKey
      ? processes.find((p) => p.key === compareKey) ?? null
      : null;
  const compareLogLines = compareProc?.logId ? logs[compareProc.logId] ?? [] : null;

  const closePanel = useCallback((): void => {
    setSelectedKey(null);
    setCompareKey(null);
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (e.key === '/') {
        if (typing) return;
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key === 'Escape') {
        if (document.activeElement === searchRef.current) {
          searchRef.current?.blur();
        } else {
          closePanel();
        }
        return;
      }
      if (typing) return;
      if (e.key === 't') {
        toggleTheme();
        return;
      }
      if (view !== 'dashboard') return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const ordered = [...visibleProcesses].sort((a, b) =>
          (a.startedAt ?? '').localeCompare(b.startedAt ?? ''),
        );
        if (ordered.length === 0) return;
        const at = ordered.findIndex((p) => p.key === selectedKey);
        if (at < 0) {
          setSelectedKey(ordered[0].key);
          return;
        }
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const next = (at + step + ordered.length) % ordered.length;
        setSelectedKey(ordered[next].key);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view, visibleProcesses, selectedKey, toggleTheme, closePanel]);

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <Toaster position="bottom-right" />
      <TopBar
        harnesses={harnesses}
        hiddenHarnesses={hiddenHarnesses}
        onToggleHarness={toggleHarness}
        query={query}
        onQueryChange={setQuery}
        onlyAlive={onlyAlive}
        onOnlyAliveChange={setOnlyAlive}
        muted={muted}
        onToggleMute={toggleMute}
        theme={theme}
        onToggleTheme={toggleTheme}
        connected={connected}
        view={view}
        onViewChange={setView}
        searchRef={searchRef}
      />

      {projects.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-4 py-1">
          {projects.map((path) => {
            const active = selectedProjects.has(path);
            const pinned = pinnedProjects.includes(path);
            return (
              <Badge
                key={path}
                variant={active ? 'secondary' : 'outline'}
                title={path}
                className={cn('gap-1 pr-1 font-normal select-none', !active && 'text-muted-foreground')}
              >
                <span className="cursor-pointer" onClick={() => toggleProject(path)}>
                  {basename(path)}
                </span>
                <button
                  type="button"
                  onClick={() => togglePin(path)}
                  title={pinned ? i18n.t('projects.unpin') : i18n.t('projects.pin')}
                  aria-label={pinned ? i18n.t('projects.unpin') : i18n.t('projects.pin')}
                  className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                >
                  {pinned ? <Star className="size-3 fill-current" /> : <StarOff className="size-3" />}
                </button>
              </Badge>
            );
          })}
        </div>
      )}

      {view === 'history' ? (
        <HistoryView
          sessions={history}
          harnessById={harnessById}
          onOpenLog={(logId) => send({ type: 'openLogDir', logId })}
        />
      ) : (
        <ResizablePanelGroup direction="vertical" className="flex-1">
          <ResizablePanel defaultSize={75} minSize={30}>
            <ResizablePanelGroup direction="horizontal">
              <ResizablePanel defaultSize={selected ? 68 : 100} minSize={30}>
                <div className="relative h-full">
                  <ProcessGraph
                    processes={visibleProcesses}
                    harnessById={harnessById}
                    selectedKey={selectedKey}
                    onSelect={setSelectedKey}
                    firstSeen={firstSeen.current}
                    sessionExtras={sessionExtras}
                  />
                  {visibleProcesses.length === 0 && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center text-sm leading-relaxed text-muted-foreground">
                      {processes.length === 0 ? (
                        <>
                          {i18n.t('graph.emptyTitle')}
                          <br />
                          {i18n.t('graph.emptyHint')}
                        </>
                      ) : (
                        i18n.t('graph.noMatches')
                      )}
                    </div>
                  )}
                </div>
              </ResizablePanel>
              {selected && (
                <>
                  <ResizableHandle
                    withHandle
                    title={i18n.t('layout.resizeHint')}
                    onDoubleClick={() => sidePanelRef.current?.resize(32)}
                  />
                  <ResizablePanel ref={sidePanelRef} defaultSize={32} minSize={20} maxSize={55}>
                    <SidePanel
                      proc={selected}
                      harness={harnessById.get(selected.harnessId)}
                      logLines={selected.logId ? logs[selected.logId] ?? [] : null}
                      events={selectedEvents}
                      onClose={closePanel}
                      onKill={(pid) => send({ type: 'kill', pid })}
                      onOpenLogDir={() =>
                        send({ type: 'openLogDir', logId: selected.logId ?? undefined })
                      }
                      compareProc={compareProc}
                      compareLogLines={compareLogLines}
                      onCompare={setCompareKey}
                    />
                  </ResizablePanel>
                </>
              )}
            </ResizablePanelGroup>
          </ResizablePanel>
          <ResizableHandle
            withHandle
            title={i18n.t('layout.resizeHint')}
            onDoubleClick={() => timelinePanelRef.current?.resize(25)}
          />
          <ResizablePanel ref={timelinePanelRef} defaultSize={25} minSize={10} maxSize={50}>
            <Timeline
              processes={visibleProcesses}
              harnessById={harnessById}
              selectedKey={selectedKey}
              onSelect={setSelectedKey}
              history={history}
            />
          </ResizablePanel>
        </ResizablePanelGroup>
      )}
    </div>
  );
}

/**
 * Three or more prompts at a near-constant interval read as a scheduled loop;
 * anything under 15s is just a fast conversation, not a loop.
 */
function detectLoop(events: AgentEvent[]): string | null {
  const prompts = events.filter((e) => e.kind === 'prompt').slice(-6);
  if (prompts.length < 3) return null;
  const intervals: number[] = [];
  for (let i = 1; i < prompts.length; i++) {
    intervals.push(Date.parse(prompts[i].at) - Date.parse(prompts[i - 1].at));
  }
  const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  if (mean < 15_000) return null;
  if (!intervals.every((iv) => Math.abs(iv - mean) <= mean * 0.25)) return null;
  return mean < 90_000 ? `~${Math.round(mean / 1000)}s` : `~${Math.round(mean / 60_000)}m`;
}
