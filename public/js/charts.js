// Small hand-rolled SVG charts with hover tooltips. One measure per chart, one axis.
import { esc } from './util.js';

const NS = 'http://www.w3.org/2000/svg';
let tip;
function tooltip() {
  if (!tip) { tip = document.createElement('div'); tip.className = 'chart-tip'; tip.hidden = true; document.body.appendChild(tip); }
  return tip;
}
function bindTip(el, html) {
  el.addEventListener('pointerenter', () => { const t = tooltip(); t.innerHTML = html; t.hidden = false; });
  el.addEventListener('pointermove', (e) => { const t = tooltip(); t.style.transform = `translate(${e.clientX + 12}px, ${e.clientY - 10}px)`; });
  el.addEventListener('pointerleave', () => { tooltip().hidden = true; });
}
const svg = (w, h) => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', `0 0 ${w} ${h}`); s.setAttribute('class', 'chart'); s.setAttribute('role', 'img'); return s; };
const el = (name, attrs) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const niceMax = (v) => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; };

/**
 * Vertical bars. data: [{ label, value, color, tip, tick }]
 * opts: { height, unit, ticks: indices to label, ariaLabel }
 */
export function bars(data, { height = 120, width = 340, unit = '', color = 'var(--chart-bar)', ariaLabel = '', yTicks = 3 } = {}) {
  const pad = { l: 30, r: 6, t: 8, b: 20 };
  const s = svg(width, height);
  s.setAttribute('aria-label', ariaLabel);
  const max = niceMax(Math.max(0, ...data.map(d => d.value ?? 0)));
  const iw = width - pad.l - pad.r, ih = height - pad.t - pad.b;
  const bw = iw / Math.max(1, data.length);
  for (let i = 0; i <= yTicks; i++) {
    const v = (max / yTicks) * i, y = pad.t + ih - (v / max) * ih;
    s.appendChild(el('line', { x1: pad.l, x2: width - pad.r, y1: y, y2: y, class: 'grid' }));
    const t = el('text', { x: pad.l - 5, y: y + 3.5, class: 'axis', 'text-anchor': 'end' }); t.textContent = `${+v.toFixed(1)}${unit}`; s.appendChild(t);
  }
  data.forEach((d, i) => {
    const x = pad.l + i * bw;
    if (d.value != null && d.value > 0) {
      const hgt = Math.max(1.5, (d.value / max) * ih);
      const r = Math.min(2, (bw - 2) / 2);
      const y = pad.t + ih - hgt;
      const path = el('path', { d: `M${x + 1},${pad.t + ih} V${y + r} q0,-${r} ${r},-${r} H${x + bw - 1 - r} q${r},0 ${r},${r} V${pad.t + ih} Z`, fill: d.color || color, class: 'bar' });
      s.appendChild(path);
    } else if (d.empty) {
      s.appendChild(el('text', { x: x + bw / 2, y: pad.t + ih - 3, class: 'axis', 'text-anchor': 'middle' })).textContent = d.empty;
    }
    const hit = el('rect', { x, y: pad.t, width: bw, height: ih, fill: 'transparent' });
    if (d.tip) bindTip(hit, d.tip);
    s.appendChild(hit);
    if (d.tick) { const t = el('text', { x: x + bw / 2, y: height - 6, class: 'axis', 'text-anchor': 'middle' }); t.textContent = d.tick; s.appendChild(t); }
  });
  s.appendChild(el('line', { x1: pad.l, x2: width - pad.r, y1: pad.t + ih, y2: pad.t + ih, class: 'baseline' }));
  return s;
}

/** Line over time. points: [{ x (ms or index), y, tip }], step: draw as steps */
export function line(points, { height = 110, width = 340, unit = '', step = false, xTicks = [], ariaLabel = '', yMin = 0, color = 'var(--chart-line)' } = {}) {
  const pad = { l: 30, r: 8, t: 8, b: 20 };
  const s = svg(width, height);
  s.setAttribute('aria-label', ariaLabel);
  const pts = points.filter(p => p.y != null);
  if (!pts.length) return s;
  const xs = pts.map(p => p.x);
  const x0 = Math.min(...xs), x1 = Math.max(...xs) || x0 + 1;
  const max = niceMax(Math.max(1, ...pts.map(p => p.y)));
  const min = Math.min(yMin, ...pts.map(p => p.y));
  const iw = width - pad.l - pad.r, ih = height - pad.t - pad.b;
  const X = (x) => pad.l + (x1 === x0 ? iw / 2 : ((x - x0) / (x1 - x0)) * iw);
  const Y = (y) => pad.t + ih - ((y - min) / (max - min || 1)) * ih;
  for (const v of [min, (min + max) / 2, max]) {
    s.appendChild(el('line', { x1: pad.l, x2: width - pad.r, y1: Y(v), y2: Y(v), class: 'grid' }));
    const t = el('text', { x: pad.l - 5, y: Y(v) + 3.5, class: 'axis', 'text-anchor': 'end' }); t.textContent = `${Math.round(v)}${unit}`; s.appendChild(t);
  }
  let d = '';
  pts.forEach((p, i) => {
    if (!i) d = `M${X(p.x)},${Y(p.y)}`;
    else d += step ? ` H${X(p.x)} V${Y(p.y)}` : ` L${X(p.x)},${Y(p.y)}`;
  });
  if (step && pts.length) d += ` H${width - pad.r}`;
  s.appendChild(el('path', { d, class: 'line', stroke: color }));
  if (pts.length <= 40) for (const p of pts) s.appendChild(el('circle', { cx: X(p.x), cy: Y(p.y), r: 2.6, class: 'dot', fill: color }));
  for (const t of xTicks) { const e = el('text', { x: X(t.x), y: height - 6, class: 'axis', 'text-anchor': 'middle' }); e.textContent = t.label; s.appendChild(e); }
  // hover: nearest point
  const hit = el('rect', { x: pad.l, y: pad.t, width: iw, height: ih, fill: 'transparent' });
  const cross = el('line', { y1: pad.t, y2: pad.t + ih, class: 'crosshair', visibility: 'hidden' });
  s.appendChild(cross);
  hit.addEventListener('pointermove', (e) => {
    const r = s.getBoundingClientRect();
    const mx = ((e.clientX - r.left) / r.width) * width;
    let best = pts[0];
    for (const p of pts) if (Math.abs(X(p.x) - mx) < Math.abs(X(best.x) - mx)) best = p;
    cross.setAttribute('x1', X(best.x)); cross.setAttribute('x2', X(best.x)); cross.setAttribute('visibility', 'visible');
    const t = tooltip(); t.innerHTML = best.tip || esc(best.y); t.hidden = false; t.style.transform = `translate(${e.clientX + 12}px, ${e.clientY - 10}px)`;
  });
  hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); tooltip().hidden = true; });
  s.appendChild(hit);
  return s;
}

/** Horizontal share bar (e.g. on-time vs late). parts: [{ value, color, label }] */
export function shareBar(parts, { ariaLabel = '' } = {}) {
  const total = parts.reduce((a, p) => a + (p.value || 0), 0) || 1;
  const wrap = document.createElement('div');
  wrap.className = 'share-bar';
  wrap.setAttribute('role', 'img'); wrap.setAttribute('aria-label', ariaLabel);
  for (const p of parts) {
    if (!p.value) continue;
    const seg = document.createElement('span');
    seg.style.flex = String(p.value / total);
    seg.style.background = p.color;
    bindTip(seg, `${esc(p.label)}: ${p.value}`);
    wrap.appendChild(seg);
  }
  return wrap;
}
