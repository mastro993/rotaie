// SQLite storage (node:sqlite, no native dependencies).
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import type { DateKey, RunSource, RunStatus } from '@rotaie/shared';
import type { LonLat } from './geo';
import type { Run } from './runs';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -64000;

CREATE TABLE IF NOT EXISTS stations (
  code TEXT PRIMARY KEY, name TEXT, short TEXT, lat REAL, lon REAL,
  region INTEGER, kind INTEGER, src TEXT, alias_of TEXT, updated INTEGER
);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, src TEXT, num TEXT, cat TEXT, op INTEGER, date TEXT,
  origin_code TEXT, origin_name TEXT, dest_code TEXT, dest_name TEXT,
  sched_dep INTEGER, sched_arr INTEGER, act_dep INTEGER, act_arr INTEGER,
  status TEXT, cancelled INTEGER DEFAULT 0, partial INTEGER DEFAULT 0,
  delay INTEGER, max_delay INTEGER, final_delay INTEGER,
  first_seen INTEGER, updated INTEGER, notes TEXT
);
CREATE INDEX IF NOT EXISTS runs_date ON runs(date);
CREATE INDEX IF NOT EXISTS runs_num ON runs(num, date);
CREATE INDEX IF NOT EXISTS runs_route ON runs(origin_code, dest_code, date);

CREATE TABLE IF NOT EXISTS stops (
  run_id TEXT, seq INTEGER, code TEXT, name TEXT, date TEXT,
  sched_arr INTEGER, sched_dep INTEGER, act_arr INTEGER, act_dep INTEGER,
  delay_arr INTEGER, delay_dep INTEGER, plat_sched TEXT, plat_act TEXT,
  kind TEXT, cancelled INTEGER DEFAULT 0,
  PRIMARY KEY (run_id, seq)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS stops_code_date ON stops(code, date);
CREATE INDEX IF NOT EXISTS stops_date ON stops(date);

CREATE TABLE IF NOT EXISTS delays (run_id TEXT, t INTEGER, delay INTEGER, place TEXT);
CREATE INDEX IF NOT EXISTS delays_run ON delays(run_id);

CREATE TABLE IF NOT EXISTS seggeom (a TEXT, b TEXT, coords TEXT, PRIMARY KEY (a, b)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
`;

// ---------- row shapes ----------

export type StationSource = 'vt' | 'italo' | 'seen';

export interface StationRow {
  code: string;
  name: string;
  short: string | null;
  lat: number | null;
  lon: number | null;
  region: number | null;
  kind: number | null;
  src: StationSource;
  alias_of: string | null;
  updated: number;
}

export interface RunRow {
  id: string;
  src: RunSource;
  num: string;
  cat: string;
  op: number | null;
  date: DateKey;
  origin_code: string | null;
  origin_name: string | null;
  dest_code: string | null;
  dest_name: string | null;
  sched_dep: number | null;
  sched_arr: number | null;
  act_dep: number | null;
  act_arr: number | null;
  status: RunStatus;
  cancelled: number;
  partial: number;
  delay: number | null;
  max_delay: number | null;
  final_delay: number | null;
  first_seen: number | null;
  updated: number | null;
  notes: string | null;
}

export interface StopRow {
  run_id: string;
  seq: number;
  code: string;
  name: string;
  date: DateKey;
  sched_arr: number | null;
  sched_dep: number | null;
  act_arr: number | null;
  act_dep: number | null;
  delay_arr: number | null;
  delay_dep: number | null;
  plat_sched: string | null;
  plat_act: string | null;
  kind: string | null;
  cancelled: number;
}

export interface DelayRow {
  t: number;
  delay: number;
  place: string | null;
}

/** A station as saved by the registry. */
export interface StationRecord {
  code: string;
  name: string;
  short?: string | null;
  lat?: number | null;
  lon?: number | null;
  region?: number | null;
  kind?: number | null;
  src?: StationSource;
  aliasOf?: string | null;
}

export type SqlParam = SQLInputValue | boolean | undefined;

const n = (v: SqlParam): SQLInputValue => {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number' && Number.isNaN(v)) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
};

export class Store {
  readonly db: DatabaseSync;
  private readonly s: Record<
    | 'upsertStation'
    | 'allStations'
    | 'upsertRun'
    | 'deleteStops'
    | 'insertStop'
    | 'insertDelay'
    | 'getRun'
    | 'getStops'
    | 'getDelays'
    | 'getGeom'
    | 'putGeom'
    | 'getKv'
    | 'putKv',
    StatementSync
  >;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(path.join(dataDir, 'rotaie.sqlite'));
    this.db.exec(SCHEMA);
    const p = (sql: string) => this.db.prepare(sql);
    this.s = {
      upsertStation: p(`INSERT INTO stations (code,name,short,lat,lon,region,kind,src,alias_of,updated) VALUES (?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(code) DO UPDATE SET name=excluded.name, short=excluded.short, lat=COALESCE(excluded.lat, stations.lat),
        lon=COALESCE(excluded.lon, stations.lon), region=excluded.region, kind=excluded.kind, src=excluded.src,
        alias_of=excluded.alias_of, updated=excluded.updated`),
      allStations: p('SELECT * FROM stations'),
      upsertRun:
        p(`INSERT INTO runs (id,src,num,cat,op,date,origin_code,origin_name,dest_code,dest_name,sched_dep,sched_arr,act_dep,act_arr,status,cancelled,partial,delay,max_delay,final_delay,first_seen,updated,notes)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET cat=excluded.cat, op=excluded.op, origin_code=excluded.origin_code, origin_name=excluded.origin_name,
        dest_code=excluded.dest_code, dest_name=excluded.dest_name, sched_dep=excluded.sched_dep, sched_arr=excluded.sched_arr,
        act_dep=excluded.act_dep, act_arr=excluded.act_arr, status=excluded.status, cancelled=excluded.cancelled, partial=excluded.partial,
        delay=excluded.delay, max_delay=excluded.max_delay, final_delay=excluded.final_delay, updated=excluded.updated, notes=excluded.notes`),
      deleteStops: p('DELETE FROM stops WHERE run_id = ?'),
      insertStop:
        p(`INSERT OR REPLACE INTO stops (run_id,seq,code,name,date,sched_arr,sched_dep,act_arr,act_dep,delay_arr,delay_dep,plat_sched,plat_act,kind,cancelled)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`),
      insertDelay: p('INSERT INTO delays (run_id,t,delay,place) VALUES (?,?,?,?)'),
      getRun: p('SELECT * FROM runs WHERE id = ?'),
      getStops: p('SELECT * FROM stops WHERE run_id = ? ORDER BY seq'),
      getDelays: p('SELECT t, delay, place FROM delays WHERE run_id = ? ORDER BY t'),
      getGeom: p('SELECT coords FROM seggeom WHERE a = ? AND b = ?'),
      putGeom: p('INSERT OR REPLACE INTO seggeom (a,b,coords) VALUES (?,?,?)'),
      getKv: p('SELECT v FROM kv WHERE k = ?'),
      putKv: p('INSERT OR REPLACE INTO kv (k,v) VALUES (?,?)'),
    };
  }

  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  getKv<T>(k: string): T | null {
    const r = this.s.getKv.get(k) as { v: string } | undefined;
    return r ? (JSON.parse(r.v) as T) : null;
  }

  setKv(k: string, v: unknown): void {
    this.s.putKv.run(k, JSON.stringify(v));
  }

  saveStations(list: StationRecord[]): void {
    const now = Date.now();
    this.tx(() => {
      for (const s of list) {
        this.s.upsertStation.run(s.code, s.name, n(s.short), n(s.lat), n(s.lon), n(s.region), n(s.kind), s.src ?? 'vt', n(s.aliasOf), now);
      }
    });
  }

  loadStations(): StationRow[] {
    return this.s.allStations.all() as unknown as StationRow[];
  }

  /** Persist a batch of runs (with their stops) in one transaction. */
  saveRuns(runs: Run[]): void {
    if (!runs.length) return;
    this.tx(() => {
      for (const r of runs) {
        this.s.upsertRun.run(
          r.id,
          r.src,
          String(r.num),
          r.cat,
          n(r.op),
          r.date,
          n(r.originCode),
          n(r.originName),
          n(r.destCode),
          n(r.destName),
          n(r.schedDep),
          n(r.schedArr),
          n(r.actDep),
          n(r.actArr),
          r.status,
          n(r.cancelled),
          n(r.partial),
          n(r.delay),
          n(r.maxDelay),
          n(r.finalDelay),
          n(r.firstSeen),
          Date.now(),
          r.notes?.length ? JSON.stringify(r.notes) : null,
        );
        this.s.deleteStops.run(r.id);
        r.stops.forEach((s, i) => {
          this.s.insertStop.run(
            r.id,
            i,
            n(s.code),
            n(s.name),
            r.date,
            n(s.schedArr),
            n(s.schedDep),
            n(s.actArr),
            n(s.actDep),
            n(s.delayArr),
            n(s.delayDep),
            n(s.platSched),
            n(s.platAct),
            n(s.kind),
            n(s.cancelled),
          );
        });
        for (const d of r._newDelays) this.s.insertDelay.run(r.id, d[0], d[1], n(d[2]));
        r._newDelays = [];
      }
    });
  }

  loadRun(id: string): { row: RunRow; stops: StopRow[]; delays: DelayRow[] } | null {
    const row = this.s.getRun.get(id) as RunRow | undefined;
    if (!row) return null;
    return {
      row,
      stops: this.s.getStops.all(id) as unknown as StopRow[],
      delays: this.s.getDelays.all(id) as unknown as DelayRow[],
    };
  }

  /** Cached track geometry of a segment: undefined = never computed, [] = no route found. */
  getGeom(a: string, b: string): LonLat[] | undefined {
    const r = this.s.getGeom.get(a, b) as { coords: string } | undefined;
    return r ? (JSON.parse(r.coords) as LonLat[]) : undefined;
  }

  putGeom(a: string, b: string, coords: LonLat[]): void {
    this.s.putGeom.run(a, b, JSON.stringify(coords));
  }

  all<T>(sql: string, ...params: SqlParam[]): T[] {
    return this.db.prepare(sql).all(...params.map(n)) as unknown as T[];
  }

  get<T>(sql: string, ...params: SqlParam[]): T | undefined {
    return this.db.prepare(sql).get(...params.map(n)) as unknown as T | undefined;
  }

  run(sql: string, ...params: SqlParam[]) {
    return this.db.prepare(sql).run(...params.map(n));
  }

  prune(beforeDate: DateKey): void {
    this.tx(() => {
      this.db.prepare('DELETE FROM delays WHERE run_id IN (SELECT id FROM runs WHERE date < ?)').run(beforeDate);
      this.db.prepare('DELETE FROM stops WHERE date < ?').run(beforeDate);
      this.db.prepare('DELETE FROM runs WHERE date < ?').run(beforeDate);
    });
  }

  close(): void {
    this.db.close();
  }
}
