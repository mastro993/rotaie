// Rebuilds Italo trains from the per-station live boards of "Italo In Viaggio".
// Each board lists trains due in the next hour or so; stitching all stations together gives
// each train's stops, scheduled and expected times and delay. A train's stop list from a
// previous day is used as a template until today's boards confirm it.
import { addDays, DAY, dateKey, HOUR, hm, hmToMs, ITALO_OP, MIN, normName, today } from '@rotaie/shared';
import type { Config } from '../config';
import type { StopRow, Store } from '../db';
import type { LiveRegistry } from '../live';
import { errorMessage, logger } from '../log';
import { newRun, type Run, recordDelay, type Stop } from '../runs';
import type { Station, Stations } from '../stations';
import type { ItaloBoard, ItaloBoardItem, ItaloSource } from '../upstream/italo';

const log = logger('italo-collector');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type ItaloRun = Run & { stopMap: Map<string, Stop> };

function sameStation(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = normName(a);
  const y = normName(b);
  return x === y || x.startsWith(y) || y.startsWith(x);
}

export class ItaloCollector {
  list: Station[] = [];
  private sweeps = 0;
  private state: 'starting' | 'ok' | 'blocked' | 'unavailable' | 'failing' = 'starting';
  private stopped = false;

  constructor(
    private readonly italo: ItaloSource | null,
    private readonly live: LiveRegistry,
    private readonly stations: Stations,
    private readonly store: Store,
    private readonly cfg: Pick<Config, 'italoIntervalS'>,
  ) {}

  start(): void {
    this.stopped = false;
    void this.loop();
  }

  stop(): void {
    this.stopped = true;
  }

  private async loadStations(): Promise<void> {
    const last = this.store.getKv<number>('stations.italo.updated') ?? 0;
    const fromDb = this.stations.from('italo');
    if (fromDb.length && Date.now() - last < 7 * DAY) {
      this.list = fromDb;
      return;
    }
    try {
      const raw = (await this.italo?.stations()) ?? [];
      if (raw.length) {
        this.list = this.stations.addItalo(raw);
        this.store.setKv('stations.italo.updated', Date.now());
        log.info(`${this.list.length} Italo stations (${this.list.filter((s) => s.aliasOf).length} matched to RFI stations)`);
        return;
      }
    } catch (e) {
      log.warn(`cannot load Italo stations: ${errorMessage(e)}`);
    }
    this.list = fromDb;
  }

  private async loop(): Promise<void> {
    const italo = this.italo;
    if (!italo) return;
    while (!this.stopped) {
      if (!this.list.length) {
        await this.loadStations();
        if (!this.list.length) {
          this.state = italo.health.blocked ? 'blocked' : 'unavailable';
          await sleep(30 * MIN);
          continue;
        }
      }
      const started = Date.now();
      let okCount = 0;
      for (const st of this.list) {
        if (this.stopped) return;
        try {
          const board = await italo.board(st.code.replace(/^IT:/, ''));
          okCount++;
          this.merge(st, board, Date.now());
        } catch {
          if (italo.health.blocked) break;
        }
        await sleep(Math.max(400, ((this.cfg.italoIntervalS * 1000) / this.list.length) * 0.8));
      }
      this.housekeeping();
      this.sweeps++;
      this.state = okCount ? 'ok' : italo.health.blocked ? 'blocked' : 'failing';
      if (!okCount) {
        log.warn(`Italo boards unavailable (${this.state}); retrying in 20 minutes`);
        await sleep(20 * MIN);
        continue;
      }
      const rest = this.cfg.italoIntervalS * 1000 - (Date.now() - started);
      if (rest > 0) await sleep(rest);
    }
  }

  private toMs(hhmm: string | null, now: number): number | null {
    if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm)) return null;
    let t = hmToMs(dateKey(now), hhmm);
    if (t == null) return null;
    if (t - now > 12 * HOUR) t -= DAY;
    else if (now - t > 12 * HOUR) t += DAY;
    return t;
  }

  private withStopMap(run: Run): ItaloRun {
    // restored after a restart: rebuild the index from the stop list
    if (!run.stopMap) run.stopMap = new Map(run.stops.map((s) => [s.code, s]));
    return run as ItaloRun;
  }

  private run(number: string, t: number): ItaloRun {
    const date = dateKey(t - 4 * HOUR);
    const id = `IT:${number}:${date}`;
    const existing = this.live.get(id);
    if (existing) return this.withStopMap(existing);
    const run = newRun({ id, src: 'italo', num: number, cat: 'ITA', op: ITALO_OP, date }) as ItaloRun;
    run.stopMap = new Map();
    run.detailed = true;
    this.applyTemplate(run);
    this.live.add(run);
    return run;
  }

  /** Previous days' stop list for the same train number, re-timed to today. */
  private applyTemplate(run: ItaloRun): void {
    const prev = this.store.get<{ id: string; date: string }>(
      `SELECT id, date FROM runs WHERE src = 'italo' AND num = ? AND date < ? AND date >= ? ORDER BY date DESC LIMIT 1`,
      run.num,
      run.date,
      addDays(run.date, -21),
    );
    if (!prev) return;
    const stops = this.store.all<StopRow>('SELECT * FROM stops WHERE run_id = ? ORDER BY seq', prev.id);
    if (stops.length < 2) return;
    let base: number | null = null;
    for (const s of stops) {
      const shift = (ms: number | null): number | null => {
        if (ms == null) return null;
        let t = hmToMs(run.date, hm(ms) as string);
        if (t == null) return null;
        if (base != null && t < base - 2 * HOUR) t += DAY;
        return t;
      };
      const stop: Stop = {
        code: s.code,
        itCode: null,
        name: s.name,
        tpl: true,
        schedArr: shift(s.sched_arr),
        schedDep: shift(s.sched_dep),
        actArr: null,
        actDep: null,
        delayArr: null,
        delayDep: null,
        platSched: s.plat_sched,
        platAct: null,
        kind: s.kind,
        cancelled: false,
        passed: false,
      };
      base = base ?? stop.schedDep ?? stop.schedArr;
      run.stopMap.set(s.code, stop);
    }
    run.originName = run.originName || (stops[0]?.name ?? null);
    run.destName = run.destName || (stops[stops.length - 1]?.name ?? null);
  }

  merge(st: Station, board: ItaloBoard, now: number): void {
    const code = st.aliasOf || st.code;
    const touched = new Set<string>();
    const upd = (item: ItaloBoardItem, isDep: boolean) => {
      const sched = this.toMs(item.sched, now);
      if (sched == null) return;
      const run = this.run(item.number, sched);
      let stop = run.stopMap.get(code);
      if (!stop) {
        stop = {
          code,
          itCode: st.code,
          name: st.name,
          schedArr: null,
          schedDep: null,
          actArr: null,
          actDep: null,
          delayArr: null,
          delayDep: null,
          platSched: null,
          platAct: null,
          kind: 'F',
          cancelled: false,
          passed: false,
        };
        run.stopMap.set(code, stop);
      }
      stop.tpl = false;
      stop.itCode = st.code;
      const est = this.toMs(item.est, now) ?? sched + item.delay * MIN;
      if (isDep) {
        stop.schedDep = sched;
        stop.bEstDep = est;
        stop.bDelayDep = item.delay;
        stop.seenDep = now;
        if (item.other) run.destName = item.other;
      } else {
        stop.schedArr = sched;
        stop.bEstArr = est;
        stop.bDelayArr = item.delay;
        stop.seenArr = now;
        if (item.other) run.originName = item.other;
      }
      if (item.platform) stop.platSched = item.platform;
      if (item.info && !run.notes.includes(item.info)) run.notes = [...run.notes, item.info].slice(-4);
      run.delay = item.delay;
      run.lastObs = now;
      run.lastObsStop = st.name;
      touched.add(run.id);
    };
    for (const d of board.departures) upd(d, true);
    for (const a of board.arrivals) upd(a, false);

    // Trains that were on this board before and are gone now have passed the station.
    for (const r of this.live.runs.values()) {
      if (r.src !== 'italo' || r.finishedAt) continue;
      const run = this.withStopMap(r);
      const stop = run.stopMap.get(code);
      if (!stop || stop.tpl) continue;
      let changed = false;
      const estDep = stop.bEstDep ?? stop.schedDep;
      if (stop.seenDep && stop.seenDep < now - 1000 && !stop.actDep && estDep != null && estDep <= now + 2 * MIN) {
        stop.actDep = Math.min(now, estDep);
        stop.delayDep = stop.bDelayDep ?? 0;
        stop.passed = true;
        changed = true;
        if (!stop.actArr && stop.schedArr) {
          stop.actArr = stop.bEstArr ?? stop.schedArr;
          stop.delayArr = stop.bDelayArr ?? stop.delayDep;
        }
      }
      const estArr = stop.bEstArr ?? stop.schedArr;
      if (stop.seenArr && stop.seenArr < now - 1000 && !stop.actArr && estArr != null && estArr <= now + 2 * MIN) {
        stop.actArr = Math.min(now, estArr);
        stop.delayArr = stop.bDelayArr ?? 0;
        stop.passed = true;
        changed = true;
      }
      if (changed) touched.add(run.id);
    }
    for (const id of touched) {
      const run = this.live.get(id);
      if (run) this.rebuild(this.withStopMap(run), now);
    }
  }

  private rebuild(run: ItaloRun, now = Date.now()): void {
    const sig = () => `${run.status}|${run.delay}|${run.stops.length}|${run.stops.filter((s) => s.passed).length}`;
    const before = sig();
    const stops = [...run.stopMap.values()].sort((a, b) => (a.schedArr ?? a.schedDep ?? 0) - (b.schedArr ?? b.schedDep ?? 0));
    // Template stops after the last confirmed stop stay; template stops before it were passed.
    const D = (run.delay || 0) * MIN;
    let prev = Number.NEGATIVE_INFINITY;
    stops.forEach((s, i) => {
      s.kind = i === 0 ? 'P' : i === stops.length - 1 ? 'A' : 'F';
      if (i === 0 && sameStation(s.name, run.originName)) s.schedArr = null;
      if (i === stops.length - 1 && stops.length > 1 && sameStation(s.name, run.destName)) s.schedDep = null;
      let arr = s.actArr ?? s.bEstArr ?? (s.schedArr != null ? s.schedArr + D : null);
      let dep = s.actDep ?? s.bEstDep ?? (s.schedDep != null ? Math.max(s.schedDep, s.schedDep + D) : null);
      if (arr == null) arr = dep;
      if (dep == null) dep = arr;
      if (!s.actArr && arr != null && arr < prev) arr = prev;
      if (!s.actDep && dep != null && arr != null && dep < arr) dep = arr;
      s.estArr = arr;
      s.estDep = dep;
      prev = Math.max(prev, dep ?? prev);
    });
    // Template stops before the first stop seen live today have already been served.
    const firstLive = stops.findIndex((s) => !s.tpl);
    const lastPassed = stops.reduce((k, s, i) => (s.passed ? i : k), -1);
    const cut = Math.max(firstLive, lastPassed);
    stops.forEach((s, i) => {
      if (i < cut && s.tpl && !s.passed) s.passed = true;
    });
    run.stops = stops;
    const first = stops[0];
    const last = stops[stops.length - 1];
    run.originCode = first?.code ?? null;
    run.destCode = last?.code ?? null;
    run.schedDep = first?.schedDep ?? null;
    run.schedArr = last?.schedArr ?? null;
    run.actDep = first?.actDep ?? null;
    run.actArr = last?.actArr ?? null;
    const reachedDest = last?.actArr && sameStation(last.name, run.destName);
    if (reachedDest) {
      run.status = 'arrived';
      run.finalDelay = last.delayArr ?? run.delay;
    } else if (stops.some((s) => s.actDep) || (first?.estDep != null && now >= first.estDep)) run.status = 'running';
    else run.status = 'planned';
    run.maxDelay = Math.max(run.maxDelay || 0, run.delay || 0);
    run.lastDet = run.lastObsStop ? { name: run.lastObsStop, t: run.lastObs ?? now, code: null, coord: null } : null;
    recordDelay(run, now);
    run.updatedAt = now;
    const after = sig();
    if (after !== before) run.version++;
    this.live.touch(run, { meta: after !== before });
    if (run.status === 'arrived' && !run.finishedAt) run.finishedAt = now;
  }

  private housekeeping(): void {
    const now = Date.now();
    const minDate = addDays(today(), -1);
    for (const run of [...this.live.runs.values()]) {
      if (run.src !== 'italo') continue;
      const last = run.stops[run.stops.length - 1];
      if (!run.finishedAt && last && now > (last.estArr ?? 0) + 45 * MIN && now - (run.lastObs ?? 0) > 45 * MIN) {
        if (!last.actArr) {
          last.actArr = last.estArr ?? null;
          last.delayArr = run.delay;
          last.passed = true;
        }
        run.status = run.stops.some((s) => s.actDep) ? 'arrived' : 'unknown';
        run.finalDelay = last.delayArr;
        run.finishedAt = now;
        this.live.touch(run);
      }
      if ((run.finishedAt && now - run.finishedAt > 15 * MIN) || run.date < minDate) this.live.remove(run);
    }
  }

  status() {
    return {
      state: this.state,
      stations: this.list.length,
      sweeps: this.sweeps,
      runs: [...this.live.runs.values()].filter((r) => r.src === 'italo').length,
      health: this.italo?.health ?? null,
    };
  }
}
