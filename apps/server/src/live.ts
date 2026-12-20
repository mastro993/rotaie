// In-memory registry of the runs being tracked right now (today and last night),
// shared by the collectors, the position engine and the API.
import { EventEmitter } from 'node:events';
import { addDays, type LiveMeta, midnight, today } from '@rotaie/shared';
import type { RunRow, StopRow, Store } from './db';
import { errorMessage, logger } from './log';
import { computeEstimates, newRun, type Run, runMeta, stopFromRow } from './runs';
import type { Stations } from './stations';

const log = logger('live');

export class LiveRegistry extends EventEmitter<{ meta: [Run]; removed: [Run] }> {
  readonly runs = new Map<string, Run>();
  private readonly bySid = new Map<number, Run>();
  private nextSid = 1;
  private readonly dirty = new Set<string>();

  constructor(private readonly store: Store) {
    super();
  }

  get(id: string): Run | null {
    return this.runs.get(id) ?? null;
  }

  getSid(sid: number): Run | null {
    return this.bySid.get(sid) ?? null;
  }

  add(run: Run): Run {
    const existing = this.runs.get(run.id);
    if (existing) return existing;
    run.sid = this.nextSid++;
    this.runs.set(run.id, run);
    this.bySid.set(run.sid, run);
    return run;
  }

  touch(run: Run, { meta = true } = {}): void {
    this.dirty.add(run.id);
    if (meta) this.emit('meta', run);
  }

  remove(run: Run): void {
    this.runs.delete(run.id);
    this.bySid.delete(run.sid);
    this.emit('removed', run);
  }

  /** Writes the runs that changed since the last flush. */
  flush(): number {
    if (!this.dirty.size) return 0;
    const batch: Run[] = [];
    for (const id of this.dirty) {
      const r = this.runs.get(id);
      if (r && (r.detailed || r.src === 'italo')) batch.push(r);
    }
    this.dirty.clear();
    try {
      this.store.saveRuns(batch);
    } catch (e) {
      log.error(`flush failed: ${errorMessage(e)}`);
    }
    return batch.length;
  }

  /** After a restart, pick up the runs that were still being tracked. */
  restore(stations: Stations): void {
    const from = addDays(today(), -1);
    const rows = this.store.all<RunRow>(`SELECT * FROM runs WHERE date >= ? AND status IN ('planned','running')`, from);
    for (const row of rows) {
      const run = newRun({
        id: row.id,
        src: row.src,
        num: row.num,
        cat: row.cat,
        op: row.op,
        date: row.date,
        dayMs: midnight(row.date),
        originCode: row.origin_code,
        originName: row.origin_name,
        destCode: row.dest_code,
        destName: row.dest_name,
        schedDep: row.sched_dep,
        schedArr: row.sched_arr,
        delay: row.delay,
      });
      run.status = row.status;
      run.maxDelay = row.max_delay ?? 0;
      run.firstSeen = row.first_seen ?? Date.now();
      run.stops = this.store.all<StopRow>('SELECT * FROM stops WHERE run_id = ? ORDER BY seq', row.id).map(stopFromRow);
      for (const s of run.stops) stations.ensure(s.code, s.name);
      run.detailed = run.stops.length > 0;
      run.delaySeries = this.store
        .all<{ t: number; delay: number; place: string | null }>('SELECT t, delay, place FROM delays WHERE run_id = ? ORDER BY t', row.id)
        .map((d) => [d.t, d.delay, d.place]);
      computeEstimates(run);
      run.nextPollAt = Date.now() + Math.random() * 60000;
      this.add(run);
    }
    if (rows.length) log.info(`restored ${rows.length} runs from the database`);
  }

  metas(filter: (r: Run) => boolean = () => true): LiveMeta[] {
    const now = Date.now();
    const out: LiveMeta[] = [];
    for (const r of this.runs.values()) if (filter(r)) out.push(runMeta(r, now));
    return out;
  }
}
