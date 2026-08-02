import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { connectWs } from './ws';
import type { HarnessDef, ProcessNode, ServerMsg } from './types';
import { ProcessGraph } from './graph/ProcessGraph';
import { SidePanel } from './panel/SidePanel';
import { Timeline } from './timeline/Timeline';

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
    <div className="app">
      <header className="topbar">
        <h1>agmon</h1>
        <div className="legend">
          {harnesses.map((h) => (
            <span key={h.id}>
              <span className="legend-dot" style={{ background: h.color }} />
              {h.label}
            </span>
          ))}
        </div>
        <span className={`conn-status ${connected ? 'up' : 'down'}`}>
          {connected ? '● conectado' : '○ reconectando…'}
        </span>
      </header>

      <main className="graph-area">
        <ProcessGraph
          processes={processes}
          harnessById={harnessById}
          selectedKey={selectedKey}
          onSelect={setSelectedKey}
          firstSeen={firstSeen.current}
        />
        {processes.length === 0 && (
          <div className="graph-empty">
            Nenhum harness detectado.
            <br />
            Inicie um claude / codex / opencode / kimi e ele aparece aqui em ~2s.
          </div>
        )}
      </main>

      {selected && (
        <SidePanel
          proc={selected}
          harness={harnessById.get(selected.harnessId)}
          logLines={selected.logId ? logs[selected.logId] ?? [] : null}
          onClose={() => setSelectedKey(null)}
        />
      )}

      <Timeline
        processes={processes}
        harnessById={harnessById}
        selectedKey={selectedKey}
        onSelect={setSelectedKey}
      />
    </div>
  );
}
