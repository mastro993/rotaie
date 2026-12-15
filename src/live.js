// In-memory registry of the runs being tracked right now (today and last night),
// shared by the collectors, the position engine and the API.
import { EventEmitter } from 'node:events';
import { newRun, computeEstimates, runMeta } from './runs.js';
import { addDays, today, midnight } from './time.js';
import { logger } from './log.js';

const log = logger('live');

export class LiveRegistry extends EventEmitter {
  constructor({ store }) {
    super();
    this.store = store;
    this.runs = new Map();
    this.bySid = new Map();
    this.nextSid = 1;
    this.dirty = new Set();
  }

  get(id) { return this.runs.get(id) || null; }
  getSid(sid) { return this.bySid.get(sid) || null; }

  add(run) {
    if (this.runs.has(run.id)) return this.runs.get(run.id);
    run.sid = this.nextSid++;
    this.runs.set(run.id, run);
    this.bySid.set(run.sid, run);
    return run;
  }

  touch(run, { meta = true } = {}) {
    this.dirty.add(run.id);
    if (meta) this.emit('meta', run);
  }

  remove(run) {
    this.runs.delete(run.id);
    this.bySid.delete(run.sid);
    this.emit('removed', run);
  }

  flush() {
    if (!this.dirty.size) return 0;
    const batch = [];
    for (const id of this.dirty) { const r = this.runs.get(id); if (r && (r.detailed || r.src === 'italo')) batch.push(r); }
    this.dirty.clear();
    try { this.store.saveRuns(batch); } catch (e) { log.error(`flush failed: ${e.message}`); }
    return batch.length;
  }

  /** After a restart, pick up the runs that were still being tracked. */
  restore(stations) {
    const from = addDays(today(), -1);
    const rows = this.store.all(`SELECT * FROM runs WHERE date >= ? AND status IN ('planned','running')`, from);
    for (const row of rows) {
      const run = newRun({
        id: row.id, src: row.src, num: row.num, cat: row.cat, op: row.op, date: row.date, dayMs: midnight(row.date),
        originCode: row.origin_code, originName: row.origin_name, destCode: row.dest_code, destName: row.dest_name,
        schedDep: row.sched_dep, schedArr: row.sched_arr, delay: row.delay,
      });
      run.status = row.status; run.maxDelay = row.max_delay ?? 0; run.firstSeen = row.first_seen;
      run.stops = this.store.all(`SELECT * FROM stops WHERE run_id = ? ORDER BY seq`, row.id).map(s => ({
        code: s.code, name: s.name, schedArr: s.sched_arr, schedDep: s.sched_dep, actArr: s.act_arr, actDep: s.act_dep,
        delayArr: s.delay_arr, delayDep: s.delay_dep, platSched: s.plat_sched, platAct: s.plat_act, kind: s.kind,
        cancelled: !!s.cancelled, passed: !!(s.act_arr || s.act_dep),
      }));
      for (const s of run.stops) stations.ensure(s.code, s.name);
      run.detailed = run.stops.length > 0;
      run.delaySeries = this.store.all(`SELECT t, delay, place FROM delays WHERE run_id = ? ORDER BY t`, row.id).map(d => [d.t, d.delay, d.place]);
      computeEstimates(run);
      run.nextPollAt = Date.now() + Math.random() * 60000;
      this.add(run);
    }
    if (rows.length) log.info(`restored ${rows.length} runs from the database`);
  }

  metas(filter = () => true) {
    const now = Date.now();
    const out = [];
    for (const r of this.runs.values()) if (filter(r)) out.push(runMeta(r, now));
    return out;
  }
}
