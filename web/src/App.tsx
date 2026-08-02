import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ImperativePanelHandle } from 'react-resizable-panels';
import { toast } from 'sonner';
import { connectWs, type WsHandle } from './ws';
import type { ClientMsg, HarnessDef, HistorySession, ProcessNode, ServerMsg } from './types';
import { ProcessGraph } from './graph/ProcessGraph';
import { SidePanel } from './panel/SidePanel';
import { Timeline } from './timeline/Timeline';
import { TopBar } from '@/components/TopBar';
import { Toaster } from '@/components/ui/sonner';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable';

const MAX_LOG_LINES = 2000;
const THEME_KEY = 'agmon-theme';
const MUTE_KEY = 'agmon-mute';

type Theme = 'light' | 'dark';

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
  const [connected, setConnected] = useState(false);
  const [harnesses, setHarnesses] = useState<HarnessDef[]>([]);
  const [processes, setProcesses] = useState<ProcessNode[]>([]);
  const [history, setHistory] = useState<HistorySession[]>([]);
  const [logs, setLogs] = useState<Record<string, string[]>>({});
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [hiddenHarnesses, setHiddenHarnesses] = useState<Set<string>>(new Set());
  const [onlyAlive, setOnlyAlive] = useState(false);
  const [query, setQuery] = useState('');
  const [muted, setMuted] = useState(() => localStorage.getItem(MUTE_KEY) === 'true');
  const [theme, setTheme] = useState<Theme>(bootTheme);

  const firstSeen = useRef(new Map<string, number>());
  const sidePanelRef = useRef<ImperativePanelHandle>(null);
  const timelinePanelRef = useRef<ImperativePanelHandle>(null);
  const wsRef = useRef<WsHandle | null>(null);
  const mutedRef = useRef(muted);
  const labelsRef = useRef(new Map<string, string>());
  const prevAlive = useRef<Set<string> | null>(null);

  useEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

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
      toast.error('Sem conexão com o backend — tente novamente em instantes.');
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
      case 'ack':
        if (msg.ok) toast.success(msg.message);
        else toast.error(msg.message);
        break;
      case 'snapshot': {
        const now = Date.now();
        for (const p of msg.processes) {
          if (!firstSeen.current.has(p.key)) firstSeen.current.set(p.key, now);
        }
        const present = new Set(msg.processes.map((p) => p.key));
        for (const key of firstSeen.current.keys()) {
          if (!present.has(key)) firstSeen.current.delete(key);
        }

        const alive = new Set(msg.processes.filter((p) => p.endedAt === null).map((p) => p.key));
        const before = prevAlive.current;
        if (before && !mutedRef.current) {
          for (const p of msg.processes) {
            const label = labelsRef.current.get(p.harnessId) ?? p.harnessId;
            if (p.endedAt === null && !before.has(p.key)) {
              toast(`${label} iniciou · PID ${p.pid}`);
            } else if (p.endedAt !== null && before.has(p.key)) {
              toast(`${label} finalizou · PID ${p.pid}`);
            }
          }
        }
        prevAlive.current = alive;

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

  const visibleProcesses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return processes.filter((p) => {
      if (hiddenHarnesses.has(p.harnessId)) return false;
      if (onlyAlive && p.endedAt !== null) return false;
      if (!q) return true;
      return (
        String(p.pid).includes(q) ||
        p.cmd.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.cwd?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [processes, hiddenHarnesses, onlyAlive, query]);

  const selected = processes.find((p) => p.key === selectedKey) ?? null;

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
      />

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
                />
                {visibleProcesses.length === 0 && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center text-sm leading-relaxed text-muted-foreground">
                    {processes.length === 0 ? (
                      <>
                        Nenhum harness detectado.
                        <br />
                        Inicie um claude / codex / opencode / kimi e ele aparece aqui em ~2s.
                      </>
                    ) : (
                      'Nenhum processo corresponde aos filtros atuais.'
                    )}
                  </div>
                )}
              </div>
            </ResizablePanel>
            {selected && (
              <>
                <ResizableHandle
                  withHandle
                  title="arraste para redimensionar · duplo clique restaura"
                  onDoubleClick={() => sidePanelRef.current?.resize(32)}
                />
                <ResizablePanel ref={sidePanelRef} defaultSize={32} minSize={20} maxSize={55}>
                  <SidePanel
                    proc={selected}
                    harness={harnessById.get(selected.harnessId)}
                    logLines={selected.logId ? logs[selected.logId] ?? [] : null}
                    onClose={() => setSelectedKey(null)}
                    onKill={(pid) => send({ type: 'kill', pid })}
                    onOpenLogDir={() => send({ type: 'openLogDir', logId: selected.logId ?? undefined })}
                  />
                </ResizablePanel>
              </>
            )}
          </ResizablePanelGroup>
        </ResizablePanel>
        <ResizableHandle
          withHandle
          title="arraste para redimensionar · duplo clique restaura"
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
    </div>
  );
}
