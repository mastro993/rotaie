// The HTTP contract between the Rotaie server and the web app.
// The server's handlers return these types and the browser reads them, so a change on
// one side that the other doesn't follow fails the type check instead of at runtime.
import type { OperatorGroup, OperatorInfo } from './operators';
import type { DateKey } from './time';

export type RunStatus = 'planned' | 'running' | 'arrived' | 'cancelled' | 'unknown';
export type RunSource = 'vt' | 'italo';
/** ViaggiaTreno stop kind: P = origin, F = intermediate, A = destination. */
export type StopKind = 'P' | 'F' | 'A' | string;

/** 0 planned, 1 running, 2 arrived, 3 cancelled. */
export type MetaStatus = 0 | 1 | 2 | 3;

/** Bits of `LiveMeta.x`. */
export const META_FLAGS = { cancelled: 1, partial: 2, deviated: 4, italo: 8 } as const;

/** Compact metadata of one train on the live layer. Short keys keep the stream small. */
export interface LiveMeta {
  /** numeric id, stable while the train is tracked */
  i: number;
  /** run id, e.g. VT:S01700:9515:2026-12-15 */
  id: string;
  /** number */
  n: string;
  /** category */
  c: string;
  /** operator code */
  o: number | null;
  /** operator group */
  g: OperatorGroup;
  /** origin / destination names and codes */
  on: string | null;
  dn: string | null;
  oc: string | null;
  dc: string | null;
  /** delay, minutes */
  d: number;
  s: MetaStatus;
  /** flags, see META_FLAGS */
  x: number;
  /** scheduled departure / arrival */
  sd: number | null;
  sa: number | null;
  /** next stop: name, expected time, platform */
  ns: string | null;
  nt: number | null;
  np: string | null;
  /** last detection: place and time */
  ld: string | null;
  lt: number | null;
  /** station codes of every stop */
  st: string[];
  /** last update */
  u: number;
}

/** 0 waiting to depart, 1 at a station, 2 moving, 3 arrived. */
export type PositionState = 0 | 1 | 2 | 3;
/** [sid, lon × 1e5, lat × 1e5, bearing in degrees, state] */
export type Position = [number, number, number, number, PositionState];

export interface LiveSnapshot {
  t: number;
  now: number;
  metas: LiveMeta[];
  pos: Position[];
}

export interface ReplayFrame {
  t: number;
  metas: LiveMeta[];
  pos: Position[];
}

/** Server-sent events on /api/stream. */
export interface StreamEvents {
  ready: { t: number };
  pos: { t: number; p: Position[] };
  meta: { u: LiveMeta[]; r: number[] };
  ping: number;
}

export interface ApiError {
  error: string;
}

// ---------- meta ----------

export interface ConfigResponse {
  onTimeMin: number;
  lateMin: number;
  pushIntervalS: number;
  operators: Record<number, OperatorInfo>;
  groups: { key: OperatorGroup; name: string }[];
  categories: Record<string, string>;
  categoryOrder: string[];
  now: number;
  today: DateKey;
}

export interface UpstreamHealth {
  ok: number;
  fail: number;
  lastOk: number | null;
  lastError: string | null;
  consecutiveFail: number;
  blocked?: boolean;
}

export interface StatusResponse {
  now: number;
  clients: number;
  runsInMemory: number;
  stations: number;
  vt: Record<string, unknown>;
  italo: Record<string, unknown>;
  rail: Record<string, unknown>;
  dbDays: { n: number; first: DateKey | null } | undefined;
}

/** [code, name, lon, lat, weight] */
export type CompactStation = [string, string, number, number, number];

export interface StationsResponse {
  stations: CompactStation[];
}

export interface StationRef {
  code: string;
  name: string;
  lon: number | null;
  lat: number | null;
}

// ---------- search ----------

export interface SearchResponse {
  trains: LiveMeta[];
  stations: (StationRef & { weight: number })[];
  history: { num: string; cat: string; op: number | null; origin: string | null; dest: string | null; runs: number; last: DateKey }[];
}

// ---------- statistics ----------

export interface Summary {
  runs: number;
  measured: number;
  cancelled: number;
  cancelRate: number | null;
  onTime: number | null;
  within15: number | null;
  avg: number | null;
  median: number | null;
  p90: number | null;
  max: number | null;
}

export type RiskLevel = 'low' | 'medium' | 'high' | 'unknown';
export interface Risk {
  level: RiskLevel;
  score: number | null;
  label: string;
}

export interface HourBucket {
  h: number;
  n: number;
  avg: number | null;
  late: number | null;
}

// ---------- train ----------

export interface TrainStop {
  code: string;
  name: string;
  lon: number | null;
  lat: number | null;
  schedArr: number | null;
  schedDep: number | null;
  actArr: number | null;
  actDep: number | null;
  estArr: number | null;
  estDep: number | null;
  delayArr: number | null;
  delayDep: number | null;
  platSched: string | null;
  platAct: string | null;
  kind: StopKind | null;
  cancelled: boolean;
  passed: boolean;
  /** from a previous day's timetable, not yet confirmed today (Italo) */
  tpl: boolean;
}

export type PositionStateName = 'waiting' | 'at' | 'moving' | 'arrived';
export interface TrainPosition {
  p: [number, number];
  b: number;
  state: PositionStateName;
  from: number;
  to: number;
}

export interface TrainDetail {
  id: string;
  sid: number | null;
  src: RunSource;
  live: boolean;
  num: string;
  cat: string;
  catName: string;
  op: number | null;
  operator: string;
  division: string;
  group: OperatorGroup;
  date: DateKey;
  status: RunStatus;
  cancelled: boolean;
  partial: boolean;
  deviated: boolean;
  origin: { code: string | null; name: string | null };
  dest: { code: string | null; name: string | null };
  schedDep: number | null;
  schedArr: number | null;
  delay: number;
  maxDelay: number | null;
  finalDelay: number | null;
  notes: string[];
  orientation: string | null;
  duration: string | null;
  lastDet: { name: string; t: number } | null;
  updatedAt: number;
  nextStop: number;
  stops: TrainStop[];
  /** [t, delay, place] */
  delaySeries: [number, number, string | null][];
  geometry: { coords: [number, number][]; pos: TrainPosition | null };
  history: { summary: Summary; recent: { date: DateKey; d: number | null; c: boolean; s: RunStatus }[] };
}

export interface TrainNumberRun {
  id: string;
  date: DateKey;
  status: RunStatus;
  cancelled: boolean;
  partial: boolean;
  origin: string | null;
  dest: string | null;
  dep: string | null;
  arr: string | null;
  finalDelay: number | null;
  maxDelay: number | null;
  cat: string;
  op: number | null;
}

export interface TrainNumberHistory {
  num: string;
  days: number;
  from: DateKey;
  to: DateKey;
  summary: Summary;
  runs: TrainNumberRun[];
  perStop: { code: string; name: string; n: number; arr: number | null; dep: number | null; cancelled: number; gain: number | null }[];
}

// ---------- stations ----------

export interface BoardItem {
  runId: string | null;
  sid: number | null;
  num: string;
  cat: string;
  op: number | null;
  other: string | null;
  sched: number;
  delay: number;
  platSched: string | null;
  platAct: string | null;
  inStation: boolean;
  done: boolean;
  cancelled: boolean;
  notStarted?: boolean;
}

export interface StationBoard {
  station: StationRef;
  departures: BoardItem[];
  arrivals: BoardItem[];
  t: number;
}

export interface StationStats {
  code: string;
  days: number;
  from: DateKey;
  to: DateKey;
  calls: number;
  departures: Summary;
  arrivals: Summary;
  cancelledCalls: number;
  byHour: HourBucket[];
  byOperator: { group: OperatorGroup; n: number; avg: number | null; late: number | null }[];
  worstTrains: { train: string; num: string; n: number; avg: number | null; late: number | null }[];
}

export interface StationInfo {
  station: StationRef & { weight: number };
  stats: StationStats;
  heading: (LiveMeta & { eta: number })[];
}

// ---------- network ----------

export interface GroupStats {
  key: string;
  runs: number;
  done: number;
  cancelled: number;
  onTime: number | null;
  avg: number | null;
}

export interface NowStats {
  running: number;
  planned: number;
  onTime: number | null;
  late15: number;
  avg: number | null;
  network: { day: number; running: number; at: number } | null;
  worstNow: LiveMeta[];
}

export interface Overview {
  date: DateKey;
  summary: Summary & { partial: number };
  byGroup: GroupStats[];
  byCategory: GroupStats[];
  byHour: HourBucket[];
  histogram: { label: string; n: number }[];
  worst: { id: string; num: string; cat: string; op: number | null; origin: string | null; dest: string | null; delay: number | null; status: RunStatus }[];
  cancelled: { id: string; num: string; cat: string; origin: string | null; dest: string | null; dep: string | null }[];
  now: NowStats | null;
}

export interface TrendDay {
  date: DateKey;
  runs: number;
  cancelled: number;
  onTime: number | null;
  avg: number | null;
}

export interface TrendResponse {
  days: TrendDay[];
}

export interface RouteRow {
  oc: string;
  dc: string;
  origin: string | null;
  dest: string | null;
  runs: number;
  cancelled: number;
  done: number;
  ontime: number;
  onTime: number | null;
  avg: number | null;
  cancelRate: number | null;
}

export interface RoutesResponse {
  routes: RouteRow[];
}

export interface Segment {
  a: string;
  b: string;
  n: number;
  gain: number | null;
  delay: number | null;
  ca: [number, number];
  cb: [number, number];
}

export interface SegmentsResponse {
  days: number;
  range: [DateKey, DateKey];
  segments: Segment[];
}

// ---------- corridors and trips ----------

export interface CorridorTrain {
  num: string;
  cat: string;
  op: number | null;
  src: RunSource;
  origin: string | null;
  dest: string | null;
  dep: string | null;
  arr: string | null;
  depMin: number | null;
  duration: number | null;
  weekdays: number[];
  lastSeen: DateKey | undefined;
  stats: Summary;
  gain: number | null;
  risk: Risk;
}

export interface Corridor {
  from: string;
  to: string;
  days: number;
  range: [DateKey, DateKey];
  summary: Summary & { avgGain: number | null };
  byHour: HourBucket[];
  trains: CorridorTrain[];
}

export interface CorridorResponse extends Corridor {
  fromStation: StationRef;
  toStation: StationRef;
}

export interface TripLive {
  runId: string;
  sid: number;
  status: RunStatus;
  delay: number;
  cancelled: boolean;
  depSched: number | null;
  depEst: number | null;
  depAct: number | null;
  platform: string | null;
  arrSched: number | null;
  arrEst: number | null;
  arrAct: number | null;
  departed: boolean;
}

export interface TripTrain {
  num: string;
  cat: string;
  op: number | null;
  src: RunSource;
  origin: string | null;
  dest: string | null;
  dep: string | null;
  arr: string | null;
  depMin: number | null;
  duration: number | null;
  weekdays: number[] | null;
  stats: Summary | null;
  risk: Risk;
  likelyRuns: boolean;
  live: TripLive | null;
}

export interface TripLeg {
  num: string;
  cat: string;
  from: string;
  to: string;
  fromCode: string | null;
  toCode: string | null;
  dep: string;
  arr: string;
  stats: Summary | null;
  risk: Risk;
}

export interface TripResponse {
  from: StationRef;
  to: StationRef;
  date: DateKey;
  time: string;
  days: number;
  summary: Corridor['summary'];
  byHour: HourBucket[];
  trains: TripTrain[];
  solutions: { duration: string | null; legs: TripLeg[] }[] | null;
}
