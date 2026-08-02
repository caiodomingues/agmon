import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { connectWs } from './ws';
import type { HarnessDef, ProcessNode, ServerMsg } from './types';
import { ProcessGraph } from './graph/ProcessGraph';
import { SidePanel } from './panel/SidePanel';
import { Timeline } from './timeline/Timeline';
import { Badge } from '@/components/ui/badge';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable';

const MAX_LOG_LINES = 2000;

export default function App(): JSX.Element {
  const [connected, setConnected] = useState(false);
  const [harnesses, setHarnesses] = useState<HarnessDef[]>([]);
  const [processes, setProcesses] = useState<ProcessNode[]>([]);
  const [logs, setLogs] = useState<Record<string, string[]>>({});
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const firstSeen = useRef(new Map<string, number>());

  const onMessage = useCallback((msg: ServerMsg) => {
    switch (msg.type) {
      case 'hello':
        setHarnesses(msg.config.harnesses);
        break;
      case 'snapshot': {
        const now = Date.now();
        for (const p of msg.processes) {
          if (!firstSeen.current.has(p.key)) firstSeen.current.set(p.key, now);
        }
        const alive = new Set(msg.processes.map((p) => p.key));
        for (const key of firstSeen.current.keys()) {
          if (!alive.has(key)) firstSeen.current.delete(key);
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
    }
  }, []);

  useEffect(() => connectWs(onMessage, setConnected), [onMessage]);

  const harnessById = useMemo(
    () => new Map(harnesses.map((h) => [h.id, h])),
    [harnesses],
  );

  const selected = processes.find((p) => p.key === selectedKey) ?? null;

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <header className="flex h-11 shrink-0 items-center gap-4 border-b px-4">
        <h1 className="text-sm font-semibold tracking-tight">agmon</h1>
        <div className="flex items-center gap-2">
          {harnesses.map((h) => (
            <Badge key={h.id} variant="outline" className="gap-1.5 font-normal text-muted-foreground">
              <span className="size-2 rounded-full" style={{ background: h.color }} />
              {h.label}
            </Badge>
          ))}
        </div>
        <Badge
          variant={connected ? 'secondary' : 'destructive'}
          className="ml-auto font-normal"
        >
          {connected ? 'conectado' : 'reconectando…'}
        </Badge>
      </header>

      <ResizablePanelGroup direction="vertical" className="flex-1">
        <ResizablePanel defaultSize={75} minSize={30}>
          <ResizablePanelGroup direction="horizontal">
            <ResizablePanel defaultSize={selected ? 68 : 100} minSize={30}>
              <div className="relative h-full">
                <ProcessGraph
                  processes={processes}
                  harnessById={harnessById}
                  selectedKey={selectedKey}
                  onSelect={setSelectedKey}
                  firstSeen={firstSeen.current}
                />
                {processes.length === 0 && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center text-sm leading-relaxed text-muted-foreground">
                    Nenhum harness detectado.
                    <br />
                    Inicie um claude / codex / opencode / kimi e ele aparece aqui em ~2s.
                  </div>
                )}
              </div>
            </ResizablePanel>
            {selected && (
              <>
                <ResizableHandle withHandle />
                <ResizablePanel defaultSize={32} minSize={20} maxSize={55}>
                  <SidePanel
                    proc={selected}
                    harness={harnessById.get(selected.harnessId)}
                    logLines={selected.logId ? logs[selected.logId] ?? [] : null}
                    onClose={() => setSelectedKey(null)}
                  />
                </ResizablePanel>
              </>
            )}
          </ResizablePanelGroup>
        </ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel defaultSize={25} minSize={10} maxSize={50}>
          <Timeline
            processes={processes}
            harnessById={harnessById}
            selectedKey={selectedKey}
            onSelect={setSelectedKey}
          />
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}
