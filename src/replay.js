// "Time machine": rebuilds where every train was at any past moment from the stored history.
import { computeEstimates, newRun, runMeta } from './runs.js';
import { delayAt } from './positions.js';

const STATE = { waiting: 0, at: 1, moving: 2, arrived: 3 };
const BUCKET = 10 * 60000;

export class Replay {
  constructor({ store, engine }) {
    this.store = store; this.engine = engine;
    this.cache = new Map(); // bucket -> runs active in that 10-minute window
    this.sids = new Map();  // run id -> stable numeric id, so trains animate across buckets
  }

  sid(id) {
    let v = this.sids.get(id);
    if (!v) { v = this.sids.size + 1; this.sids.set(id, v); if (this.sids.size > 200000) this.sids.clear(); }
    return v;
  }

  /** Runs that were on the move at some point in the 10-minute bucket containing t. */
  _load(t) {
    const b = Math.floor(t / BUCKET);
    const hit = this.cache.get(b);
    if (hit && (Date.now() - t > 3600000 || Date.now() - hit.loaded < 60000)) return hit.runs;
    const from = b * BUCKET - 15 * 60000, to = (b + 1) * BUCKET + 15 * 60000;
    const where = `r.status != 'planned' AND r.cancelled = 0 AND r.sched_dep <= ? AND r.sched_dep >= ?
      AND COALESCE(r.act_arr, r.sched_arr + COALESCE(r.max_delay, 0) * 60000, r.sched_dep + 86400000) >= ?`;
    const params = [to, from - 30 * 3600000, from];
    const rows = this.store.all(`SELECT r.* FROM runs r WHERE ${where}`, ...params);
    const stops = this.store.all(`SELECT s.* FROM stops s JOIN runs r ON r.id = s.run_id WHERE ${where} ORDER BY s.run_id, s.seq`, ...params);
    const byRun = new Map();
    for (const s of stops) {
      let a = byRun.get(s.run_id); if (!a) byRun.set(s.run_id, a = []);
      a.push({
        code: s.code, name: s.name, schedArr: s.sched_arr, schedDep: s.sched_dep, actArr: s.act_arr, actDep: s.act_dep,
        delayArr: s.delay_arr, delayDep: s.delay_dep, platSched: s.plat_sched, platAct: s.plat_act, kind: s.kind,
        cancelled: !!s.cancelled, passed: !!(s.act_arr || s.act_dep),
      });
    }
    const runs = [];
    for (const row of rows) {
      const run = newRun({
        id: row.id, src: row.src, num: row.num, cat: row.cat, op: row.op, date: row.date,
        originCode: row.origin_code, originName: row.origin_name, destCode: row.dest_code, destName: row.dest_name,
        schedDep: row.sched_dep, schedArr: row.sched_arr, delay: row.final_delay ?? row.delay ?? 0,
      });
      run.sid = this.sid(row.id);
      run.status = row.status; run.partial = !!row.partial;
      run.stops = byRun.get(row.id) || [];
      run.detailed = run.stops.length > 0;
      if (!run.detailed) continue;
      computeEstimates(run);
      const first = run.stops.find(s => s.estDep != null), last = [...run.stops].reverse().find(s => s.estArr != null);
      run._from = first?.estDep ?? row.sched_dep; run._to = last?.estArr ?? row.sched_arr;
      runs.push(run);
    }
    this.cache.set(b, { runs, loaded: Date.now() });
    if (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value);
    return runs;
  }

  at(t) {
    const out = { t, metas: [], pos: [] };
    for (const run of this._load(t)) {
      if (run._from == null || run._to == null || t < run._from - 10 * 60000 || t > run._to + 5 * 60000) continue;
      const p = this.engine.at(run, t);
      if (!p) continue;
      const m = runMeta(run, t);
      m.d = delayAt(run, t);
      m.s = t < run._from ? 0 : t > run._to ? 2 : 1;
      const next = run.stops.find(s => !s.cancelled && (s.estArr ?? s.estDep) > t);
      m.ns = next?.name || null; m.nt = next ? (next.estArr ?? next.estDep) : null; m.np = next ? (next.platAct || next.platSched) : null;
      out.metas.push(m);
      out.pos.push([run.sid, Math.round(p.p[0] * 1e5), Math.round(p.p[1] * 1e5), Math.round(p.b), STATE[p.state] ?? 2]);
    }
    return out;
  }
}
