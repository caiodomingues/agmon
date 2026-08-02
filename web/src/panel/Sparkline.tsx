interface Props {
  label: string;
  values: number[];
  /** Pre-formatted with its unit (e.g. '12.4%', '380 MB'). */
  current: string;
  color: string;
}

const VB_W = 180;
const VB_H = 36;
const PAD = 3;

export function Sparkline({ label, values, current, color }: Props): JSX.Element {
  const pts = points(values);
  return (
    <div className="min-w-0 flex-1">
      <div className="text-[10px] tracking-wide text-muted-foreground uppercase">{label}</div>
      <div className="flex items-center gap-2">
        <svg
          className="h-9 min-w-0 flex-1"
          viewBox={`0 0 ${VB_W} ${VB_H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`${label}: ${current}`}
        >
          <line
            x1={0}
            y1={VB_H - 0.5}
            x2={VB_W}
            y2={VB_H - 0.5}
            className="stroke-border"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
          {pts && (
            <>
              <polygon
                points={`0,${VB_H} ${pts} ${VB_W},${VB_H}`}
                fill={color}
                opacity={0.12}
              />
              <polyline
                points={pts}
                fill="none"
                stroke={color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
        </svg>
        <span className="w-16 shrink-0 text-right text-[11px] tabular-nums">{current}</span>
      </div>
    </div>
  );
}

/** null when there are not enough samples to draw a line. */
function points(values: number[]): string | null {
  if (values.length < 2) return null;
  const max = Math.max(...values, 0);
  const scale = max > 0 ? max : 1;
  const usable = VB_H - PAD * 2;
  const step = VB_W / (values.length - 1);
  return values
    .map((v, i) => `${(i * step).toFixed(2)},${(VB_H - PAD - (v / scale) * usable).toFixed(2)}`)
    .join(' ');
}
