import { useEffect, useMemo, useRef, useState } from 'react';
import type { HarnessDef, HistorySession, ProcessNode } from '../types';
import { Button } from '@/components/ui/button';

const ROW_H = 18;
const LABEL_W = 150;

const WINDOWS = [
  { id: '15m', label: '15m', ms: 15 * 60 * 1000, tick: 5 * 60 * 1000 },
  { id: '1h', label: '1h', ms: 60 * 60 * 1000, tick: 15 * 60 * 1000 },
  { id: '24h', label: '24h', ms: 24 * 60 * 60 * 1000, tick: 4 * 60 * 60 * 1000 },
] as const;

type WindowId = (typeof WINDOWS)[number]['id'];

interface Bar {
  key: string;
  pid: number;
  harnessId: string;
  start: number;
  end: number | null;
}

interface Props {
  processes: ProcessNode[];
  harnessById: Map<string, HarnessDef>;
  selectedKey: string | null;
  onSelect: (key: string) => void;
  history: HistorySession[];
}

export function Timeline({ processes, harnessById, selectedKey, onSelect, history }: Props): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [windowId, setWindowId] = useState<WindowId>('15m');

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(Math.max(LABEL_W + 200, Math.floor(w)));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const win = WINDOWS.find((w) => w.id === windowId) ?? WINDOWS[0];
  const now = Date.now();

  const bars = useMemo(() => {
    const byKey = new Map<string, Bar>();
    for (const h of history) {
      const start = Date.parse(h.startedAt);
      if (Number.isNaN(start)) continue;
      const end = Date.parse(h.endedAt);
      byKey.set(h.key, {
        key: h.key,
        pid: h.pid,
        harnessId: h.harnessId,
        start,
        end: Number.isNaN(end) ? start : end,
      });
    }
    for (const p of processes) {
      if (!p.startedAt) continue;
      const start = Date.parse(p.startedAt);
      if (Number.isNaN(start)) continue;
      byKey.set(p.key, {
        key: p.key,
        pid: p.pid,
        harnessId: p.harnessId,
        start,
        end: p.endedAt ? Date.parse(p.endedAt) : null,
      });
    }
    return [...byKey.values()].sort((a, b) => a.start - b.start);
  }, [processes, history]);

  const windowStart = now - win.ms;
  const visible = bars.filter((b) => (b.end ?? now) >= windowStart && b.start <= now);
  const plotW = width - LABEL_W;
  const height = Math.max(visible.length * ROW_H + 20, 60);

  const x = (t: number): number => LABEL_W + Math.max(0, Math.min(1, (t - windowStart) / win.ms)) * plotW;

  return (
    <footer ref={containerRef} className="h-full overflow-x-hidden overflow-y-auto border-t bg-card/50 px-2.5 py-1.5">
      <div className="flex justify-end gap-1 pb-1">
        {WINDOWS.map((w) => (
          <Button
            key={w.id}
            size="sm"
            variant={w.id === windowId ? 'secondary' : 'ghost'}
            className="h-6 px-2 text-[11px]"
            onClick={() => setWindowId(w.id)}
          >
            {w.label}
          </Button>
        ))}
      </div>
      <svg width={width - 20} height={height} className="block">
        {gridTicks(windowStart, now, win.tick).map((t) => (
          <g key={t}>
            <line x1={x(t)} y1={0} x2={x(t)} y2={height - 14} className="stroke-border" />
            <text x={x(t) + 3} y={height - 3} className="fill-muted-foreground font-sans text-[10px]">
              {new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </text>
          </g>
        ))}
        {visible.map((b, i) => {
          const end = b.end ?? now;
          const color = harnessById.get(b.harnessId)?.color ?? '#888';
          const y = i * ROW_H + 4;
          return (
            <g key={b.key} className="cursor-pointer" onClick={() => onSelect(b.key)}>
              <rect
                x={0}
                y={y - 2}
                width={width}
                height={ROW_H - 2}
                className="fill-transparent hover:fill-foreground/5"
              />
              <text x={4} y={y + 9} className="fill-muted-foreground font-sans text-[10px]">
                {(harnessById.get(b.harnessId)?.label ?? b.harnessId).slice(0, 16)} · {b.pid}
              </text>
              <rect
                x={x(b.start)}
                y={y}
                width={Math.max(3, x(end) - x(b.start))}
                height={ROW_H - 8}
                rx={3}
                fill={color}
                opacity={b.end ? 0.3 : b.key === selectedKey ? 1 : 0.75}
                stroke={b.key === selectedKey ? 'currentColor' : 'none'}
              />
            </g>
          );
        })}
      </svg>
    </footer>
  );
}

function gridTicks(start: number, end: number, step: number): number[] {
  const first = Math.ceil(start / step) * step;
  const ticks: number[] = [];
  for (let t = first; t <= end; t += step) ticks.push(t);
  return ticks;
}
