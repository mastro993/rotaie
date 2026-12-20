// Small hand-rolled SVG charts with hover tooltips. One measure per chart, one axis.
import { useStore } from '@tanstack/react-store';
import { type ReactNode, useRef, useState } from 'react';
import { setUi, ui } from '../lib/ui-store';

const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
};

const showTip = (content: ReactNode, e: React.PointerEvent) => setUi({ tip: { content, x: e.clientX, y: e.clientY } });
const hideTip = () => setUi({ tip: null });

/** The floating tooltip shared by every chart. */
export function ChartTip() {
  const tip = useStore(ui, (s) => s.tip);
  if (!tip) return null;
  return (
    <div className="chart-tip" style={{ transform: `translate(${tip.x + 12}px, ${tip.y - 10}px)` }}>
      {tip.content}
    </div>
  );
}

export interface BarDatum {
  value: number | null;
  color?: string;
  tip?: ReactNode;
  tick?: string;
  empty?: string;
}

/** Vertical bars. */
export function Bars({
  data,
  height = 120,
  width = 340,
  unit = '',
  color = 'var(--chart-bar)',
  ariaLabel = '',
  yTicks = 3,
}: {
  data: BarDatum[];
  height?: number;
  width?: number;
  unit?: string;
  color?: string;
  ariaLabel?: string;
  yTicks?: number;
}) {
  const pad = { l: 30, r: 6, t: 8, b: 20 };
  const max = niceMax(Math.max(0, ...data.map((d) => d.value ?? 0)));
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const bw = iw / Math.max(1, data.length);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="chart" role="img" aria-label={ariaLabel} onPointerLeave={hideTip}>
      {Array.from({ length: yTicks + 1 }, (_, i) => {
        const v = (max / yTicks) * i;
        const y = pad.t + ih - (v / max) * ih;
        return (
          <g key={`y${i}`}>
            <line x1={pad.l} x2={width - pad.r} y1={y} y2={y} className="grid" />
            <text x={pad.l - 5} y={y + 3.5} className="axis" textAnchor="end">
              {`${+v.toFixed(1)}${unit}`}
            </text>
          </g>
        );
      })}
      {data.map((d, i) => {
        const x = pad.l + i * bw;
        let bar: ReactNode = null;
        if (d.value != null && d.value > 0) {
          const hgt = Math.max(1.5, (d.value / max) * ih);
          const r = Math.min(2, (bw - 2) / 2);
          const y = pad.t + ih - hgt;
          bar = (
            <path
              d={`M${x + 1},${pad.t + ih} V${y + r} q0,-${r} ${r},-${r} H${x + bw - 1 - r} q${r},0 ${r},${r} V${pad.t + ih} Z`}
              fill={d.color || color}
              className="bar"
            />
          );
        } else if (d.empty) {
          bar = (
            <text x={x + bw / 2} y={pad.t + ih - 3} className="axis" textAnchor="middle">
              {d.empty}
            </text>
          );
        }
        return (
          <g key={i}>
            {bar}
            <rect x={x} y={pad.t} width={bw} height={ih} fill="transparent" onPointerMove={d.tip ? (e) => showTip(d.tip, e) : undefined} />
            {d.tick ? (
              <text x={x + bw / 2} y={height - 6} className="axis" textAnchor="middle">
                {d.tick}
              </text>
            ) : null}
          </g>
        );
      })}
      <line x1={pad.l} x2={width - pad.r} y1={pad.t + ih} y2={pad.t + ih} className="baseline" />
    </svg>
  );
}

export interface LinePoint {
  x: number;
  y: number | null;
  tip?: ReactNode;
}

/** A line over time (or over an index). */
export function LineChart({
  points,
  height = 110,
  width = 340,
  unit = '',
  step = false,
  xTicks = [],
  ariaLabel = '',
  yMin = 0,
  color = 'var(--chart-line)',
}: {
  points: LinePoint[];
  height?: number;
  width?: number;
  unit?: string;
  step?: boolean;
  xTicks?: { x: number; label: string }[];
  ariaLabel?: string;
  yMin?: number;
  color?: string;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [cross, setCross] = useState<number | null>(null);
  const pad = { l: 30, r: 8, t: 8, b: 20 };
  const pts = points.filter((p): p is LinePoint & { y: number } => p.y != null);
  if (!pts.length) return <svg viewBox={`0 0 ${width} ${height}`} className="chart" role="img" aria-label={ariaLabel} />;
  const xs = pts.map((p) => p.x);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs) || x0 + 1;
  const max = niceMax(Math.max(1, ...pts.map((p) => p.y)));
  const min = Math.min(yMin, ...pts.map((p) => p.y));
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const xAt = (x: number) => pad.l + (x1 === x0 ? iw / 2 : ((x - x0) / (x1 - x0)) * iw);
  const yAt = (y: number) => pad.t + ih - ((y - min) / (max - min || 1)) * ih;
  let d = '';
  pts.forEach((p, i) => {
    if (!i) d = `M${xAt(p.x)},${yAt(p.y)}`;
    else d += step ? ` H${xAt(p.x)} V${yAt(p.y)}` : ` L${xAt(p.x)},${yAt(p.y)}`;
  });
  if (step) d += ` H${width - pad.r}`;
  const onMove = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const mx = ((e.clientX - r.left) / r.width) * width;
    let best = pts[0] as (typeof pts)[number];
    for (const p of pts) if (Math.abs(xAt(p.x) - mx) < Math.abs(xAt(best.x) - mx)) best = p;
    setCross(xAt(best.x));
    showTip(best.tip ?? String(best.y), e);
  };
  return (
    <svg ref={ref} viewBox={`0 0 ${width} ${height}`} className="chart" role="img" aria-label={ariaLabel}>
      {[min, (min + max) / 2, max].map((v) => (
        <g key={`g${v}`}>
          <line x1={pad.l} x2={width - pad.r} y1={yAt(v)} y2={yAt(v)} className="grid" />
          <text x={pad.l - 5} y={yAt(v) + 3.5} className="axis" textAnchor="end">
            {`${Math.round(v)}${unit}`}
          </text>
        </g>
      ))}
      <path d={d} className="line" stroke={color} />
      {pts.length <= 40 && pts.map((p) => <circle key={`p${p.x}`} cx={xAt(p.x)} cy={yAt(p.y)} r={2.6} className="dot" fill={color} />)}
      {xTicks.map((t) => (
        <text key={`t${t.x}`} x={xAt(t.x)} y={height - 6} className="axis" textAnchor="middle">
          {t.label}
        </text>
      ))}
      {cross != null && <line x1={cross} x2={cross} y1={pad.t} y2={pad.t + ih} className="crosshair" />}
      <rect
        x={pad.l}
        y={pad.t}
        width={iw}
        height={ih}
        fill="transparent"
        onPointerMove={onMove}
        onPointerLeave={() => {
          setCross(null);
          hideTip();
        }}
      />
    </svg>
  );
}

/** Horizontal share bar (e.g. on-time vs late). */
export function ShareBar({ parts, ariaLabel = '' }: { parts: { value: number; color: string; label: string }[]; ariaLabel?: string }) {
  const total = parts.reduce((a, p) => a + (p.value || 0), 0) || 1;
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a CSS bar chart, labelled as one image
    <div className="share-bar" role="img" aria-label={ariaLabel}>
      {parts
        .filter((p) => p.value)
        .map((p) => (
          <span
            key={p.label}
            style={{ flex: String(p.value / total), background: p.color }}
            onPointerMove={(e) => showTip(`${p.label}: ${p.value}`, e)}
            onPointerLeave={hideTip}
          />
        ))}
    </div>
  );
}
