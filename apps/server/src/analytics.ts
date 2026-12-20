// Performance analytics over the collected history (SQLite).
import {
  addDays,
  type Corridor,
  type CorridorTrain,
  type DateKey,
  type GroupStats,
  type HourBucket,
  hm,
  minuteOfDay,
  type OperatorGroup,
  type Overview,
  operatorInfo,
  type Risk,
  type RouteRow,
  type RunSource,
  type RunStatus,
  type SegmentsResponse,
  type StationStats,
  type Summary,
  type TrainNumberHistory,
  type TrendDay,
  today,
  weekdayIndex,
} from '@rotaie/shared';
import type { Thresholds } from './config';
import type { RunRow, Store } from './db';
import type { Stations } from './stations';

const pct = (arr: number[], p: number): number | null => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1));
  return s[i] ?? null;
};
const avg = (arr: number[]): number | null => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
const r1 = (v: number | null | undefined): number | null => (v == null ? null : Math.round(v * 10) / 10);
const share = (n: number, d: number): number | null => (d ? Math.round((n / d) * 1000) / 10 : null);
const hours = <T>(make: (h: number) => T): T[] => Array.from({ length: 24 }, (_, h) => make(h));

export function summarize(delays: number[], cancelled: number, total: number, cfg: Thresholds): Summary {
  const late = delays.map((d) => Math.max(0, d));
  return {
    runs: total,
    measured: delays.length,
    cancelled,
    cancelRate: share(cancelled, total),
    onTime: share(delays.filter((d) => d <= cfg.onTimeMin).length, delays.length),
    within15: share(delays.filter((d) => d <= cfg.lateMin).length, delays.length),
    avg: r1(avg(late)),
    median: pct(late, 0.5),
    p90: pct(late, 0.9),
    max: late.length ? Math.max(...late) : null,
  };
}

/** Risk of a journey on one train, from its history on that stretch. */
export function riskOf(s: Summary | null | undefined): Risk {
  if (!s?.runs) return { level: 'unknown', score: null, label: 'No history yet' };
  const pLate = s.measured ? 100 - (s.within15 ?? 100) : 0;
  const score = Math.round(Math.min(100, (s.cancelRate || 0) * 1.5 + pLate));
  const level = s.runs < 3 ? 'unknown' : score < 10 ? 'low' : score < 25 ? 'medium' : 'high';
  const label =
    level === 'unknown'
      ? `Only ${s.runs} run${s.runs === 1 ? '' : 's'} observed`
      : `${pLate.toFixed(0)}% arrived 15+ min late${s.cancelRate ? `, ${s.cancelRate}% cancelled` : ''}`;
  return { level, score, label };
}

const FINISHED: RunStatus[] = ['arrived', 'cancelled', 'unknown'];

interface Bucket {
  n: number;
  sum: number;
  late: number;
}

export class Analytics {
  private readonly cache = new Map<string, { t: number; v: unknown }>();

  constructor(
    private readonly store: Store,
    private readonly stations: Pick<Stations, 'coord'>,
    private readonly cfg: Thresholds,
  ) {}

  private cached<T>(key: string, ttlMs: number, fn: () => T): T {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.t < ttlMs) return hit.v as T;
    const v = fn();
    this.cache.set(key, { t: Date.now(), v });
    if (this.cache.size > 300) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    return v;
  }

  range(days: number, until: DateKey = today()): [DateKey, DateKey] {
    return [addDays(until, -(days - 1)), until];
  }

  private bucketOut(b: Bucket & { h: number }): HourBucket {
    return { h: b.h, n: b.n, avg: b.n ? r1(b.sum / b.n) : null, late: share(b.late, b.n) };
  }

  // ---------------- one train number ----------------
  train(num: string, { days = 30 } = {}): TrainNumberHistory {
    const [from, to] = this.range(days);
    return this.cached(`train:${num}:${from}:${to}`, 60000, () => {
      const runs = this.store.all<RunRow>('SELECT * FROM runs WHERE num = ? AND date BETWEEN ? AND ? ORDER BY date', String(num), from, to);
      const done = runs.filter((r) => FINISHED.includes(r.status) || r.date < today());
      const finals = done.filter((r) => !r.cancelled && r.final_delay != null).map((r) => r.final_delay as number);
      const cancelled = done.filter((r) => r.cancelled).length;
      const perStop = this.store
        .all<{ code: string; name: string; seq: number; n: number; arr: number | null; dep: number | null; canc: number }>(
          `SELECT s.code, MAX(s.name) name, MIN(s.seq) seq, COUNT(*) n,
            AVG(CASE WHEN s.act_arr IS NOT NULL THEN MAX(0, s.delay_arr) END) arr,
            AVG(CASE WHEN s.act_dep IS NOT NULL THEN MAX(0, s.delay_dep) END) dep,
            SUM(CASE WHEN s.cancelled = 1 THEN 1 ELSE 0 END) canc
          FROM stops s JOIN runs r ON r.id = s.run_id
          WHERE r.num = ? AND r.date BETWEEN ? AND ?
          GROUP BY s.code ORDER BY seq`,
          String(num),
          from,
          to,
        )
        .map((x) => ({ code: x.code, name: x.name, n: x.n, arr: r1(x.arr), dep: r1(x.dep), cancelled: x.canc, gain: null as number | null }));
      let prev: number | null = null;
      for (const s of perStop) {
        const here = s.arr ?? s.dep;
        s.gain = prev != null && here != null ? r1(here - prev) : null;
        prev = s.dep ?? s.arr ?? prev;
      }
      return {
        num: String(num),
        days,
        from,
        to,
        summary: summarize(finals, cancelled, done.length, this.cfg),
        runs: runs.map((r) => ({
          id: r.id,
          date: r.date,
          status: r.status,
          cancelled: !!r.cancelled,
          partial: !!r.partial,
          origin: r.origin_name,
          dest: r.dest_name,
          dep: hm(r.sched_dep),
          arr: hm(r.sched_arr),
          finalDelay: r.final_delay,
          maxDelay: r.max_delay,
          cat: r.cat,
          op: r.op,
        })),
        perStop,
      };
    });
  }

  // ---------------- one station ----------------
  station(code: string, { days = 14 } = {}): StationStats {
    const [from, to] = this.range(days);
    return this.cached(`station:${code}:${from}:${to}`, 120000, () => {
      const rows = this.store.all<{
        dd: number | null;
        ad: number | null;
        sd: number | null;
        da: number | null;
        aa: number | null;
        sa: number | null;
        c: number;
        k: string | null;
        num: string;
        cat: string;
        op: number | null;
        rc: number;
      }>(
        `SELECT s.delay_dep dd, s.act_dep ad, s.sched_dep sd, s.delay_arr da, s.act_arr aa, s.sched_arr sa, s.cancelled c, s.kind k,
          r.num, r.cat, r.op, r.cancelled rc
        FROM stops s JOIN runs r ON r.id = s.run_id
        WHERE s.code = ? AND s.date BETWEEN ? AND ?`,
        code,
        from,
        to,
      );
      const deps = rows.filter((x) => x.ad != null && x.dd != null).map((x) => x.dd as number);
      const arrs = rows.filter((x) => x.aa != null && x.da != null).map((x) => x.da as number);
      const cancelled = rows.filter((x) => x.c || x.rc).length;
      const byHour = hours((h) => ({ h, n: 0, sum: 0, late: 0 }));
      const byTrain = new Map<string, Bucket & { train: string; num: string }>();
      const byOp = new Map<OperatorGroup, Bucket & { group: OperatorGroup }>();
      const late = this.cfg.onTimeMin;
      for (const x of rows) {
        const t = x.sd ?? x.sa;
        const d = x.ad != null ? x.dd : x.aa != null ? x.da : null;
        if (t == null || d == null) continue;
        const b = byHour[Math.floor(minuteOfDay(t) / 60)]!;
        b.n++;
        b.sum += Math.max(0, d);
        if (d > late) b.late++;
        const k = `${x.cat} ${x.num}`;
        const e = byTrain.get(k) ?? { train: k, num: x.num, n: 0, sum: 0, late: 0 };
        e.n++;
        e.sum += Math.max(0, d);
        if (d > late) e.late++;
        byTrain.set(k, e);
        const g = operatorInfo(x.op).group;
        const o = byOp.get(g) ?? { group: g, n: 0, sum: 0, late: 0 };
        o.n++;
        o.sum += Math.max(0, d);
        if (d > late) o.late++;
        byOp.set(g, o);
      }
      return {
        code,
        days,
        from,
        to,
        calls: rows.length,
        departures: summarize(deps, 0, deps.length, this.cfg),
        arrivals: summarize(arrs, 0, arrs.length, this.cfg),
        cancelledCalls: cancelled,
        byHour: byHour.map((b) => this.bucketOut(b)),
        byOperator: [...byOp.values()].map((o) => ({ group: o.group, n: o.n, avg: r1(o.sum / o.n), late: share(o.late, o.n) })),
        worstTrains: [...byTrain.values()]
          .filter((e) => e.n >= Math.min(3, days))
          .map((e) => ({ train: e.train, num: e.num, n: e.n, avg: r1(e.sum / e.n), late: share(e.late, e.n) }))
          .sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0))
          .slice(0, 12),
      };
    });
  }

  // ---------------- a stretch between two stations ----------------
  private corridorRows(fromCode: string, toCode: string, fromDate: DateKey, toDate: DateKey) {
    return this.store.all<{
      id: string;
      num: string;
      cat: string;
      op: number | null;
      src: RunSource;
      date: DateKey;
      status: RunStatus;
      rc: number;
      origin_name: string | null;
      dest_name: string | null;
      asd: number;
      aad: number | null;
      add_: number | null;
      ac: number;
      ap: string | null;
      bsa: number | null;
      baa: number | null;
      bda: number | null;
      bc: number;
    }>(
      `SELECT r.id, r.num, r.cat, r.op, r.src, r.date, r.status, r.cancelled rc, r.origin_name, r.dest_name,
        a.sched_dep asd, a.act_dep aad, a.delay_dep add_, a.cancelled ac, a.plat_sched ap,
        b.sched_arr bsa, b.act_arr baa, b.delay_arr bda, b.cancelled bc
      FROM stops a JOIN stops b ON b.run_id = a.run_id AND b.seq > a.seq
      JOIN runs r ON r.id = a.run_id
      WHERE a.code = ? AND b.code = ? AND a.date BETWEEN ? AND ? AND a.sched_dep IS NOT NULL`,
      fromCode,
      toCode,
      fromDate,
      toDate,
    );
  }

  corridor(fromCode: string, toCode: string, { days = 28 } = {}): Corridor {
    const [from, to] = this.range(days);
    return this.cached(`corr:${fromCode}:${toCode}:${from}:${to}`, 120000, () => {
      const rows = this.corridorRows(fromCode, toCode, from, to);
      const td = today();
      interface Acc {
        num: string;
        cat: string;
        op: number | null;
        src: RunSource;
        origin: string | null;
        dest: string | null;
        deps: number[];
        arrs: number[];
        durs: number[];
        delays: number[];
        gains: number[];
        cancelled: number;
        total: number;
        dates: DateKey[];
        weekdays: number[];
      }
      const trains = new Map<string, Acc>();
      const all = { delays: [] as number[], gains: [] as number[], cancelled: 0, total: 0 };
      const byHour = hours((h) => ({ h, delays: [] as number[] }));
      for (const x of rows) {
        if (!(x.date < td || FINISHED.includes(x.status))) continue;
        const key = `${x.src}:${x.num}`;
        let t = trains.get(key);
        if (!t) {
          t = {
            num: x.num,
            cat: x.cat,
            op: x.op,
            src: x.src,
            origin: x.origin_name,
            dest: x.dest_name,
            deps: [],
            arrs: [],
            durs: [],
            delays: [],
            gains: [],
            cancelled: 0,
            total: 0,
            dates: [],
            weekdays: Array.from({ length: 7 }, () => 0),
          };
          trains.set(key, t);
        }
        t.total++;
        all.total++;
        t.dates.push(x.date);
        t.weekdays[weekdayIndex(x.date)]!++;
        t.deps.push(minuteOfDay(x.asd));
        if (x.bsa) {
          t.arrs.push(minuteOfDay(x.bsa));
          t.durs.push(Math.round((x.bsa - x.asd) / 60000));
        }
        const cancelled = x.rc || x.ac || x.bc || (x.status === 'arrived' && x.baa == null && x.aad == null);
        if (cancelled) {
          t.cancelled++;
          all.cancelled++;
          continue;
        }
        if (x.baa != null && x.bda != null) {
          t.delays.push(x.bda);
          all.delays.push(x.bda);
          byHour[Math.floor(minuteOfDay(x.asd) / 60)]!.delays.push(x.bda);
          if (x.aad != null && x.add_ != null) {
            t.gains.push(x.bda - x.add_);
            all.gains.push(x.bda - x.add_);
          }
        }
      }
      const mode = (arr: number[]): number | null => {
        const m = new Map<number, number>();
        let best: number | null = null;
        let bc = 0;
        for (const v of arr) {
          const c = (m.get(v) ?? 0) + 1;
          m.set(v, c);
          if (c > bc) {
            bc = c;
            best = v;
          }
        }
        return best;
      };
      const fmtMin = (m: number | null) => (m == null ? null : `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
      const list: CorridorTrain[] = [...trains.values()]
        .map((t) => {
          const s = summarize(t.delays, t.cancelled, t.total, this.cfg);
          return {
            num: t.num,
            cat: t.cat,
            op: t.op,
            src: t.src,
            origin: t.origin,
            dest: t.dest,
            dep: fmtMin(mode(t.deps)),
            arr: fmtMin(mode(t.arrs)),
            depMin: mode(t.deps),
            duration: mode(t.durs),
            weekdays: t.weekdays,
            lastSeen: t.dates[t.dates.length - 1],
            stats: s,
            gain: r1(avg(t.gains)),
            risk: riskOf(s),
          };
        })
        .sort((a, b) => (a.depMin ?? 0) - (b.depMin ?? 0));
      return {
        from: fromCode,
        to: toCode,
        days,
        range: [from, to],
        summary: { ...summarize(all.delays, all.cancelled, all.total, this.cfg), avgGain: r1(avg(all.gains)) },
        byHour: byHour.map((b) => ({
          h: b.h,
          n: b.delays.length,
          avg: r1(avg(b.delays.map((d) => Math.max(0, d)))),
          late: share(b.delays.filter((d) => d > this.cfg.onTimeMin).length, b.delays.length),
        })),
        trains: list,
      };
    });
  }

  // ---------------- whole network, one day ----------------
  overview(date: DateKey = today()): Omit<Overview, 'now'> {
    return this.cached(`ov:${date}`, date === today() ? 45000 : 600000, () => {
      const runs = this.store.all<RunRow>(
        'SELECT id, num, cat, op, src, status, cancelled, partial, final_delay, max_delay, delay, sched_dep, sched_arr, origin_name, dest_name FROM runs WHERE date = ?',
        date,
      );
      const done = runs.filter((r) => r.status === 'arrived' && !r.cancelled && r.final_delay != null);
      const finals = done.map((r) => r.final_delay as number);
      type Acc = { key: string; runs: number; done: number; onTime: number; sum: number; cancelled: number };
      const groups = new Map<string, Acc>();
      const cats = new Map<string, Acc>();
      const add = (map: Map<string, Acc>, key: string, r: RunRow) => {
        const e = map.get(key) ?? { key, runs: 0, done: 0, onTime: 0, sum: 0, cancelled: 0 };
        e.runs++;
        if (r.cancelled) e.cancelled++;
        else if (r.status === 'arrived' && r.final_delay != null) {
          e.done++;
          e.sum += Math.max(0, r.final_delay);
          if (r.final_delay <= this.cfg.onTimeMin) e.onTime++;
        }
        map.set(key, e);
      };
      for (const r of runs) {
        add(groups, operatorInfo(r.op).group, r);
        add(cats, r.cat, r);
      }
      const fin = (e: Acc): GroupStats => ({
        key: e.key,
        runs: e.runs,
        done: e.done,
        cancelled: e.cancelled,
        onTime: share(e.onTime, e.done),
        avg: e.done ? r1(e.sum / e.done) : null,
      });
      const byHour = hours((h) => ({ h, n: 0, sum: 0, late: 0 }));
      for (const r of done) {
        const t = r.sched_arr ?? r.sched_dep;
        if (t == null) continue;
        const b = byHour[Math.floor(minuteOfDay(t) / 60)]!;
        const fd = r.final_delay as number;
        b.n++;
        b.sum += Math.max(0, fd);
        if (fd > this.cfg.onTimeMin) b.late++;
      }
      const bands: [number, number, string][] = [
        [-999, 0, 'early / on time'],
        [1, 5, '1–5'],
        [6, 15, '6–15'],
        [16, 30, '16–30'],
        [31, 60, '31–60'],
        [61, 9999, '60+'],
      ];
      return {
        date,
        summary: {
          ...summarize(finals, runs.filter((r) => r.cancelled).length, runs.length, this.cfg),
          partial: runs.filter((r) => r.partial).length,
        },
        byGroup: [...groups.values()].map(fin).sort((a, b) => b.runs - a.runs),
        byCategory: [...cats.values()].map(fin).sort((a, b) => b.runs - a.runs),
        byHour: byHour.map((b) => this.bucketOut(b)),
        histogram: bands.map(([a, b, label]) => ({
          label,
          n: finals.filter((d) => (a === -999 ? d <= 0 : d >= a && d <= b)).length,
        })),
        worst: runs
          .filter((r) => !r.cancelled)
          .sort((a, b) => (b.final_delay ?? b.max_delay ?? 0) - (a.final_delay ?? a.max_delay ?? 0))
          .slice(0, 15)
          .map((r) => ({
            id: r.id,
            num: r.num,
            cat: r.cat,
            op: r.op,
            origin: r.origin_name,
            dest: r.dest_name,
            delay: r.final_delay ?? r.max_delay,
            status: r.status,
          })),
        cancelled: runs
          .filter((r) => r.cancelled)
          .slice(0, 40)
          .map((r) => ({ id: r.id, num: r.num, cat: r.cat, origin: r.origin_name, dest: r.dest_name, dep: hm(r.sched_dep) })),
      };
    });
  }

  trend(days = 30): TrendDay[] {
    const [from, to] = this.range(days);
    return this.cached(`trend:${from}:${to}`, 300000, () =>
      this.store
        .all<{ date: DateKey; runs: number; cancelled: number; done: number; ontime: number; avg: number | null }>(
          `SELECT date, COUNT(*) runs,
            SUM(CASE WHEN cancelled = 1 THEN 1 ELSE 0 END) cancelled,
            SUM(CASE WHEN cancelled = 0 AND final_delay IS NOT NULL THEN 1 ELSE 0 END) done,
            SUM(CASE WHEN cancelled = 0 AND final_delay IS NOT NULL AND final_delay <= ? THEN 1 ELSE 0 END) ontime,
            AVG(CASE WHEN cancelled = 0 AND final_delay IS NOT NULL THEN MAX(0, final_delay) END) avg
          FROM runs WHERE date BETWEEN ? AND ? GROUP BY date ORDER BY date`,
          this.cfg.onTimeMin,
          from,
          to,
        )
        .map((x) => ({ date: x.date, runs: x.runs, cancelled: x.cancelled, onTime: share(x.ontime, x.done), avg: r1(x.avg) })),
    );
  }

  /** Where delay builds up: average delay gained between consecutive stops. */
  segments({ days = 7, minN = 5 } = {}): SegmentsResponse {
    const [from, to] = this.range(days);
    return this.cached(`seg:${from}:${to}:${minN}`, 600000, () => {
      const rows = this.store.all<{ ac: string; bc: string; n: number; g: number; d: number }>(
        `SELECT a.code ac, b.code bc, COUNT(*) n, AVG(b.delay_arr - a.delay_dep) g, AVG(MAX(0, b.delay_arr)) d
        FROM stops a JOIN stops b ON b.run_id = a.run_id AND b.seq = a.seq + 1
        WHERE a.date BETWEEN ? AND ? AND a.act_dep IS NOT NULL AND b.act_arr IS NOT NULL
          AND a.delay_dep IS NOT NULL AND b.delay_arr IS NOT NULL AND a.cancelled = 0 AND b.cancelled = 0
        GROUP BY a.code, b.code HAVING n >= ?`,
        from,
        to,
        minN,
      );
      const segments: SegmentsResponse['segments'] = [];
      for (const x of rows) {
        const A = this.stations.coord(x.ac);
        const B = this.stations.coord(x.bc);
        if (!A || !B) continue;
        segments.push({ a: x.ac, b: x.bc, n: x.n, gain: r1(x.g), delay: r1(x.d), ca: A, cb: B });
      }
      return { days, range: [from, to], segments };
    });
  }

  /** Busiest origin→destination relations with their punctuality. */
  routes({ days = 7, limit = 60 } = {}): RouteRow[] {
    const [from, to] = this.range(days);
    return this.cached(`routes:${from}:${to}`, 600000, () =>
      this.store
        .all<Omit<RouteRow, 'onTime' | 'cancelRate'>>(
          `SELECT origin_code oc, dest_code dc, MAX(origin_name) origin, MAX(dest_name) dest, COUNT(*) runs,
            SUM(CASE WHEN cancelled = 1 THEN 1 ELSE 0 END) cancelled,
            SUM(CASE WHEN cancelled = 0 AND final_delay IS NOT NULL THEN 1 ELSE 0 END) done,
            SUM(CASE WHEN cancelled = 0 AND final_delay IS NOT NULL AND final_delay <= ? THEN 1 ELSE 0 END) ontime,
            AVG(CASE WHEN cancelled = 0 AND final_delay IS NOT NULL THEN MAX(0, final_delay) END) avg
          FROM runs WHERE date BETWEEN ? AND ? AND origin_code IS NOT NULL AND dest_code IS NOT NULL
          GROUP BY origin_code, dest_code HAVING runs >= 3 ORDER BY runs DESC LIMIT ?`,
          this.cfg.onTimeMin,
          from,
          to,
          limit,
        )
        .map((x) => ({ ...x, onTime: share(x.ontime, x.done), avg: r1(x.avg), cancelRate: share(x.cancelled, x.runs) })),
    );
  }

  /** Station importance = runs calling there in the last week (used for search ranking and map styling). */
  stationWeights(): Map<string, number> {
    const rows = this.store.all<{ code: string; n: number }>('SELECT code, COUNT(*) n FROM stops WHERE date >= ? GROUP BY code', addDays(today(), -7));
    return new Map(rows.map((r) => [r.code, r.n]));
  }
}
