import { useEffect, useMemo, useRef, useState } from 'react';
import type { HarnessDef, ProcessNode } from '../types';

const ROW_H = 18;
const LABEL_W = 150;
const WINDOW_MS = 15 * 60 * 1000;

interface Props {
  processes: ProcessNode[];
  harnessById: Map<string, HarnessDef>;
  selectedKey: string | null;
  onSelect: (key: string) => void;
}

export function Timeline({ processes, harnessById, selectedKey, onSelect }: Props): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);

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

  const now = Date.now();
  const rows = useMemo(
    () =>
      [...processes]
        .filter((p) => p.startedAt)
        .sort((a, b) => Date.parse(a.startedAt!) - Date.parse(b.startedAt!)),
    [processes],
  );

  const windowStart = now - WINDOW_MS;
  const plotW = width - LABEL_W;
  const height = Math.max(rows.length * ROW_H + 20, 60);

  const x = (t: number): number =>
    LABEL_W + Math.max(0, Math.min(1, (t - windowStart) / WINDOW_MS)) * plotW;

  return (
    <footer ref={containerRef} className="h-full overflow-x-hidden overflow-y-auto border-t bg-card/50 px-2.5 py-1.5">
      <svg width={width - 20} height={height} className="block">
        {gridTicks(windowStart, now).map((t) => (
          <g key={t}>
            <line x1={x(t)} y1={0} x2={x(t)} y2={height - 14} className="stroke-border" />
            <text x={x(t) + 3} y={height - 3} className="fill-muted-foreground font-sans text-[10px]">
              {new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </text>
          </g>
        ))}
        {rows.map((p, i) => {
          const start = Date.parse(p.startedAt!);
          const end = p.endedAt ? Date.parse(p.endedAt) : now;
          if (end < windowStart) return null;
          const color = harnessById.get(p.harnessId)?.color ?? '#888';
          const y = i * ROW_H + 4;
          return (
            <g key={p.key} className="cursor-pointer" onClick={() => onSelect(p.key)}>
              <rect
                x={0}
                y={y - 2}
                width={width}
                height={ROW_H - 2}
                className="fill-transparent hover:fill-foreground/5"
              />
              <text x={4} y={y + 9} className="fill-muted-foreground font-sans text-[10px]">
                {(harnessById.get(p.harnessId)?.label ?? p.harnessId).slice(0, 16)} · {p.pid}
              </text>
              <rect
                x={x(start)}
                y={y}
                width={Math.max(3, x(end) - x(start))}
                height={ROW_H - 8}
                rx={3}
                fill={color}
                opacity={p.endedAt ? 0.3 : p.key === selectedKey ? 1 : 0.75}
                stroke={p.key === selectedKey ? 'currentColor' : 'none'}
              />
            </g>
          );
        })}
      </svg>
    </footer>
  );
}

function gridTicks(start: number, end: number): number[] {
  const step = 5 * 60 * 1000;
  const first = Math.ceil(start / step) * step;
  const ticks: number[] = [];
  for (let t = first; t <= end; t += step) ticks.push(t);
  return ticks;
}
