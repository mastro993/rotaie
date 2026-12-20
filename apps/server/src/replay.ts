// "Time machine": rebuilds where every train was at any past moment from the stored history.
import { HOUR, MIN, type ReplayFrame } from '@rotaie/shared';
import type { RunRow, SqlParam, StopRow, Store } from './db';
import { STATE } from './hub';
import { delayAt, type PositionEngine } from './positions';
import { computeEstimates, type Run, runFromRow, runMeta, type Stop, stopFromRow } from './runs';

const BUCKET = 10 * MIN;

type ReplayRun = Run & { from: number | null; to: number | null };

export class Replay {
  private readonly cache = new Map<number, { runs: ReplayRun[]; loaded: number }>();
  /** run id -> stable numeric id, so trains animate across buckets */
  private readonly sids = new Map<string, number>();

  constructor(
    private readonly store: Store,
    private readonly engine: PositionEngine,
  ) {}

  private sid(id: string): number {
    let v = this.sids.get(id);
    if (!v) {
      v = this.sids.size + 1;
      this.sids.set(id, v);
      if (this.sids.size > 200000) this.sids.clear();
    }
    return v;
  }

  /** Runs that were on the move at some point in the 10-minute bucket containing t. */
  private load(t: number): ReplayRun[] {
    const b = Math.floor(t / BUCKET);
    const hit = this.cache.get(b);
    if (hit && (Date.now() - t > HOUR || Date.now() - hit.loaded < MIN)) return hit.runs;
    const from = b * BUCKET - 15 * MIN;
    const to = (b + 1) * BUCKET + 15 * MIN;
    const where = `r.status != 'planned' AND r.cancelled = 0 AND r.sched_dep <= ? AND r.sched_dep >= ?
      AND COALESCE(r.act_arr, r.sched_arr + COALESCE(r.max_delay, 0) * 60000, r.sched_dep + 86400000) >= ?`;
    const params: SqlParam[] = [to, from - 30 * HOUR, from];
    const rows = this.store.all<RunRow>(`SELECT r.* FROM runs r WHERE ${where}`, ...params);
    const stops = this.store.all<StopRow>(`SELECT s.* FROM stops s JOIN runs r ON r.id = s.run_id WHERE ${where} ORDER BY s.run_id, s.seq`, ...params);
    const byRun = new Map<string, Stop[]>();
    for (const s of stops) {
      const a = byRun.get(s.run_id);
      if (a) a.push(stopFromRow(s));
      else byRun.set(s.run_id, [stopFromRow(s)]);
    }
    const runs: ReplayRun[] = [];
    for (const row of rows) {
      const run = runFromRow(row) as ReplayRun;
      run.sid = this.sid(row.id);
      run.status = row.status;
      run.partial = !!row.partial;
      run.stops = byRun.get(row.id) ?? [];
      run.detailed = run.stops.length > 0;
      if (!run.detailed) continue;
      computeEstimates(run);
      const first = run.stops.find((s) => s.estDep != null);
      const last = [...run.stops].reverse().find((s) => s.estArr != null);
      run.from = first?.estDep ?? row.sched_dep;
      run.to = last?.estArr ?? row.sched_arr;
      runs.push(run);
    }
    this.cache.set(b, { runs, loaded: Date.now() });
    if (this.cache.size > 24) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    return runs;
  }

  at(t: number): ReplayFrame {
    const out: ReplayFrame = { t, metas: [], pos: [] };
    for (const run of this.load(t)) {
      if (run.from == null || run.to == null || t < run.from - 10 * MIN || t > run.to + 5 * MIN) continue;
      const p = this.engine.at(run, t);
      if (!p) continue;
      const m = runMeta(run, t);
      m.d = delayAt(run, t);
      m.s = t < run.from ? 0 : t > run.to ? 2 : 1;
      const next = run.stops.find((s) => !s.cancelled && (s.estArr ?? s.estDep ?? 0) > t);
      m.ns = next?.name ?? null;
      m.nt = next ? (next.estArr ?? next.estDep ?? null) : null;
      m.np = next ? next.platAct || next.platSched : null;
      out.metas.push(m);
      out.pos.push([run.sid, Math.round(p.p[0] * 1e5), Math.round(p.p[1] * 1e5), Math.round(p.b), STATE[p.state] ?? 2]);
    }
    return out;
  }
}
