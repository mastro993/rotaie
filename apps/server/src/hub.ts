// Pushes live positions and metadata changes to connected browsers.
import { type LiveSnapshot, MIN, type Position, type PositionState, type PositionStateName } from '@rotaie/shared';
import type { LiveRegistry } from './live';
import type { PositionEngine } from './positions';
import { type Run, runMeta } from './runs';
import type { SseHub } from './sse';

export const STATE: Record<PositionStateName, PositionState> = { waiting: 0, at: 1, moving: 2, arrived: 3 };

export function visibleAt(run: Run, t: number): boolean {
  if (run.status === 'cancelled' && !run.partial) return false;
  if (run.status === 'running') return true;
  if (run.status === 'planned') {
    const dep = run.stops[0]?.estDep ?? run.schedDep;
    return dep != null && dep - t < 15 * MIN && dep - t > -60 * MIN && run.detailed;
  }
  if (run.status === 'arrived' || run.status === 'unknown') {
    const arr = run.actArr ?? run.stops[run.stops.length - 1]?.estArr;
    return arr != null && t - arr < 8 * MIN;
  }
  return false;
}

/** Compact positions: [sid, lon*1e5, lat*1e5, bearing, state]. */
export function positionsFor(runs: Iterable<Run>, engine: PositionEngine, t: number): Position[] {
  const out: Position[] = [];
  for (const run of runs) {
    if (!visibleAt(run, t)) continue;
    const p = engine.at(run, t);
    if (!p) continue;
    out.push([run.sid, Math.round(p.p[0] * 1e5), Math.round(p.p[1] * 1e5), Math.round(p.b), STATE[p.state] ?? 2]);
  }
  return out;
}

export class LiveHub {
  private readonly intervalMs: number;
  private readonly pendingMeta = new Map<number, Run>();
  private readonly pendingRemoved = new Set<number>();
  private lastPositions: { t: number; p: Position[] } = { t: Date.now(), p: [] };
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly live: LiveRegistry,
    private readonly engine: PositionEngine,
    private readonly sse: SseHub,
    pushIntervalS: number,
  ) {
    this.intervalMs = pushIntervalS * 1000;
    live.on('meta', (run) => {
      this.pendingMeta.set(run.sid, run);
      this.pendingRemoved.delete(run.sid);
    });
    live.on('removed', (run) => {
      this.pendingMeta.delete(run.sid);
      this.pendingRemoved.add(run.sid);
    });
  }

  start(): void {
    this.timers = [setInterval(() => this.pushPositions(), this.intervalMs), setInterval(() => this.pushMeta(), 2000)];
    this.pushPositions();
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
  }

  pushPositions(): void {
    const t = Date.now();
    this.lastPositions = { t, p: positionsFor(this.live.runs.values(), this.engine, t) };
    this.sse.broadcast('pos', this.lastPositions);
  }

  pushMeta(): void {
    if (!this.pendingMeta.size && !this.pendingRemoved.size) return;
    const now = Date.now();
    const u = [...this.pendingMeta.values()].map((r) => runMeta(r, now));
    const r = [...this.pendingRemoved];
    this.pendingMeta.clear();
    this.pendingRemoved.clear();
    this.sse.broadcast('meta', { u, r });
  }

  snapshot(): LiveSnapshot {
    return {
      t: this.lastPositions.t,
      metas: this.live.metas((r) => r.detailed || r.status !== 'planned'),
      pos: this.lastPositions.p,
      now: Date.now(),
    };
  }
}
