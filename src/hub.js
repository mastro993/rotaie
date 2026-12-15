// Pushes live positions and metadata changes to connected browsers.
import { runMeta } from './runs.js';

const STATE = { waiting: 0, at: 1, moving: 2, arrived: 3 };

export function visibleAt(run, t) {
  if (run.status === 'cancelled' && !run.partial) return false;
  if (run.status === 'running') return true;
  if (run.status === 'planned') {
    const dep = run.stops[0]?.estDep ?? run.schedDep;
    return dep != null && dep - t < 15 * 60000 && dep - t > -60 * 60000 && run.detailed;
  }
  if (run.status === 'arrived' || run.status === 'unknown') {
    const arr = run.actArr ?? run.stops[run.stops.length - 1]?.estArr;
    return arr != null && t - arr < 8 * 60000;
  }
  return false;
}

/** Compact positions: [sid, lon*1e5, lat*1e5, bearing, state]. */
export function positionsFor(runs, engine, t) {
  const out = [];
  for (const run of runs) {
    if (!visibleAt(run, t)) continue;
    const p = engine.at(run, t);
    if (!p) continue;
    out.push([run.sid, Math.round(p.p[0] * 1e5), Math.round(p.p[1] * 1e5), Math.round(p.b), STATE[p.state] ?? 2]);
  }
  return out;
}

export class LiveHub {
  constructor({ live, engine, sse, pushIntervalS }) {
    this.live = live; this.engine = engine; this.sse = sse; this.intervalMs = pushIntervalS * 1000;
    this.pendingMeta = new Map();
    this.pendingRemoved = new Set();
    this.lastPositions = { t: Date.now(), p: [] };
    live.on('meta', (run) => { this.pendingMeta.set(run.sid, run); this.pendingRemoved.delete(run.sid); });
    live.on('removed', (run) => { this.pendingMeta.delete(run.sid); this.pendingRemoved.add(run.sid); });
  }

  start() {
    this.timers = [
      setInterval(() => this.pushPositions(), this.intervalMs),
      setInterval(() => this.pushMeta(), 2000),
    ];
    this.pushPositions();
  }

  pushPositions() {
    const t = Date.now();
    this.lastPositions = { t, p: positionsFor(this.live.runs.values(), this.engine, t) };
    this.sse.broadcast('pos', this.lastPositions);
  }

  pushMeta() {
    if (!this.pendingMeta.size && !this.pendingRemoved.size) return;
    const now = Date.now();
    const u = [...this.pendingMeta.values()].map(r => runMeta(r, now));
    const r = [...this.pendingRemoved];
    this.pendingMeta.clear(); this.pendingRemoved.clear();
    this.sse.broadcast('meta', { u, r });
  }

  snapshot() {
    const now = Date.now();
    return { t: this.lastPositions.t, metas: this.live.metas(r => r.detailed || r.status !== 'planned'), pos: this.lastPositions.p, now };
  }
}
