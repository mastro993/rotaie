// A "run" is one train on one service day: e.g. FR 9515 Milano C.le → Salerno on 2026-12-15.
// This module turns ViaggiaTreno payloads into runs and estimates the times still to come.
import {
  categoryOf,
  type DateKey,
  dateKey,
  HOUR,
  type LiveMeta,
  type MetaStatus,
  MIN,
  midnight,
  operatorInfo,
  type RunSource,
  type RunStatus,
} from '@rotaie/shared';
import type { RunRow, StopRow } from './db';
import type { LonLat } from './geo';
import type { Stations } from './stations';
import type { VTTrain } from './upstream/viaggiatreno';

export interface Stop {
  code: string;
  name: string;
  schedArr: number | null;
  schedDep: number | null;
  actArr: number | null;
  actDep: number | null;
  delayArr: number | null;
  delayDep: number | null;
  platSched: string | null;
  platAct: string | null;
  kind: string | null;
  cancelled: boolean;
  passed: boolean;
  /** expected times, filled by computeEstimates */
  estArr?: number | null;
  estDep?: number | null;
  /** from a previous day's timetable, not confirmed today (Italo) */
  tpl?: boolean;
  // Italo board bookkeeping
  itCode?: string | null;
  bEstArr?: number | null;
  bEstDep?: number | null;
  bDelayArr?: number | null;
  bDelayDep?: number | null;
  seenArr?: number;
  seenDep?: number;
}

export interface LastDetection {
  name: string;
  t: number;
  code: string | null;
  coord: LonLat | null;
}

/** [t, delay, place] */
export type DelaySample = [number, number, string | null];

export interface Run {
  id: string;
  /** numeric id while tracked in memory (0 = not tracked) */
  sid: number;
  src: RunSource;
  num: string;
  cat: string;
  op: number | null;
  date: DateKey;
  dayMs: number | null;
  originCode: string | null;
  originName: string | null;
  destCode: string | null;
  destName: string | null;
  schedDep: number | null;
  schedArr: number | null;
  actDep: number | null;
  actArr: number | null;
  stops: Stop[];
  delay: number;
  maxDelay: number;
  finalDelay: number | null;
  status: RunStatus;
  cancelled: boolean;
  partial: boolean;
  deviated: boolean;
  lastDet: LastDetection | null;
  notes: string[];
  orientation: string | null;
  duration: string | null;
  firstSeen: number;
  updatedAt: number;
  polledAt: number;
  nextPollAt: number;
  errors: number;
  finishedAt: number | null;
  delaySeries: DelaySample[];
  /** samples not yet written to the database */
  _newDelays: DelaySample[];
  detailed: boolean;
  version: number;
  // Italo bookkeeping
  stopMap?: Map<string, Stop>;
  lastObs?: number;
  lastObsStop?: string;
}

export function vtRunId(origin: string, number: string | number, dayMs: number): string {
  return `VT:${origin}:${number}:${dateKey(dayMs + 3 * HOUR)}`;
}

export interface NewRunFields {
  id: string;
  src?: RunSource;
  num: string | number;
  cat?: string;
  op?: number | null;
  date: DateKey;
  dayMs?: number | null;
  originCode?: string | null;
  originName?: string | null;
  destCode?: string | null;
  destName?: string | null;
  schedDep?: number | null;
  schedArr?: number | null;
  delay?: number | null;
}

export function newRun(fields: NewRunFields): Run {
  return {
    id: fields.id,
    sid: 0,
    src: fields.src ?? 'vt',
    num: String(fields.num),
    cat: fields.cat || 'REG',
    op: fields.op ?? null,
    date: fields.date,
    dayMs: fields.dayMs ?? (fields.date ? midnight(fields.date) : null),
    originCode: fields.originCode || null,
    originName: fields.originName || null,
    destCode: fields.destCode || null,
    destName: fields.destName || null,
    schedDep: fields.schedDep ?? null,
    schedArr: fields.schedArr ?? null,
    actDep: null,
    actArr: null,
    stops: [],
    delay: fields.delay ?? 0,
    maxDelay: fields.delay ?? 0,
    finalDelay: null,
    status: 'planned',
    cancelled: false,
    partial: false,
    deviated: false,
    lastDet: null,
    notes: [],
    orientation: null,
    duration: null,
    firstSeen: Date.now(),
    updatedAt: 0,
    polledAt: 0,
    nextPollAt: 0,
    errors: 0,
    finishedAt: null,
    delaySeries: [],
    _newDelays: [],
    detailed: false,
    version: 0,
  };
}

/** A stop as stored in the database. */
export function stopFromRow(s: StopRow): Stop {
  return {
    code: s.code,
    name: s.name,
    schedArr: s.sched_arr,
    schedDep: s.sched_dep,
    actArr: s.act_arr,
    actDep: s.act_dep,
    delayArr: s.delay_arr,
    delayDep: s.delay_dep,
    platSched: s.plat_sched,
    platAct: s.plat_act,
    kind: s.kind,
    cancelled: !!s.cancelled,
    passed: !!(s.act_arr || s.act_dep),
  };
}

/** Rebuilds a run from its database row; `delay` picks which delay column to start from. */
export function runFromRow(row: RunRow, delay: number | null = row.final_delay ?? row.delay ?? 0): Run {
  return newRun({
    id: row.id,
    src: row.src,
    num: row.num,
    cat: row.cat,
    op: row.op,
    date: row.date,
    originCode: row.origin_code,
    originName: row.origin_name,
    destCode: row.dest_code,
    destName: row.dest_name,
    schedDep: row.sched_dep,
    schedArr: row.sched_arr,
    delay,
  });
}

const textOf = (v: unknown): string | null => {
  if (!v) return null;
  if (typeof v === 'string')
    return (
      v
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || null
    );
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join(' · ') || null;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return textOf(o.testo || o.descrizione || o.text || o.titolo || '');
  }
  return null;
};

/** Updates `run` in place from an andamentoTreno payload. Returns true if something relevant changed. */
export function applyVT(run: Run, raw: VTTrain, stations: Stations, now = Date.now()): boolean {
  const before = signature(run);
  const op = raw.codiceCliente ?? run.op;
  run.op = op;
  run.cat = categoryOf(raw);
  if (op === 1 && run.cat === 'REG') run.cat = 'FR';
  run.num = String(raw.numeroTreno ?? run.num);
  run.originName = raw.origine || raw.origineZero || run.originName;
  run.destName = raw.destinazione || raw.destinazioneZero || run.destName;
  run.originCode = raw.idOrigine || run.originCode;
  run.destCode = raw.idDestinazione || run.destCode;
  run.schedDep = raw.orarioPartenza ?? run.schedDep;
  run.schedArr = raw.orarioArrivo ?? run.schedArr;
  run.duration = raw.compDurata || run.duration;
  const orient = raw.compOrientamento?.[1];
  if (orient && orient !== '--') run.orientation = orient;

  const tipo = raw.tipoTreno || 'PG';
  run.cancelled = raw.provvedimento === 1 || tipo === 'ST';
  run.partial = !run.cancelled && (raw.provvedimento === 2 || ['PP', 'SI', 'SF'].includes(tipo));
  run.deviated = tipo === 'DV' || raw.provvedimento === 3;

  const notes: string[] = [];
  for (const k of ['subTitle', 'motivoRitardoPrevalente', 'descrizioneVCO', 'provvedimenti', 'segnalazioni', 'anormalita'] as const) {
    const t = textOf(raw[k]);
    if (t) notes.push(t);
  }
  if (run.cancelled) notes.unshift('Train cancelled');
  else if (run.partial) notes.unshift('Partially cancelled: some stops are not served');
  if (run.deviated) notes.unshift('Running on a diverted route');
  run.notes = [...new Set(notes)];

  const fermate = Array.isArray(raw.fermate) ? raw.fermate : [];
  if (fermate.length) {
    run.stops = fermate.map((f): Stop => {
      stations.ensure(f.id, f.stazione);
      const actArr = f.arrivoReale || null;
      const actDep = f.partenzaReale || null;
      return {
        code: f.id,
        name: f.stazione,
        schedArr: f.arrivo_teorico || null,
        schedDep: f.partenza_teorica || null,
        actArr,
        actDep,
        delayArr: actArr ? (f.ritardoArrivo ?? null) : null,
        delayDep: actDep ? (f.ritardoPartenza ?? null) : null,
        platSched: f.binarioProgrammatoArrivoDescrizione || f.binarioProgrammatoPartenzaDescrizione || null,
        platAct: f.binarioEffettivoArrivoDescrizione || f.binarioEffettivoPartenzaDescrizione || null,
        kind: f.tipoFermata || 'F',
        cancelled: f.actualFermataType === 3,
        passed: f.actualFermataType === 1 || f.actualFermataType === 2 || !!actArr || !!actDep,
      };
    });
    run.detailed = true;
    if (!run.originCode) run.originCode = run.stops[0]?.code ?? null;
    if (!run.destCode) run.destCode = run.stops[run.stops.length - 1]?.code ?? null;
  }

  if (typeof raw.ritardo === 'number') run.delay = raw.ritardo;
  const det = raw.stazioneUltimoRilevamento && raw.stazioneUltimoRilevamento !== '--' ? raw.stazioneUltimoRilevamento : null;
  if (det && raw.oraUltimoRilevamento) {
    const st = stations.findByName(det);
    run.lastDet = {
      name: det,
      t: raw.oraUltimoRilevamento,
      code: st?.code ?? null,
      coord: st?.lat != null && st.lon != null ? [st.lon, st.lat] : null,
    };
  }

  const first = run.stops[0];
  const last = run.stops[run.stops.length - 1];
  run.actDep = first?.actDep || null;
  run.actArr = last?.actArr || null;
  if (run.cancelled) run.status = 'cancelled';
  else if (raw.arrivato || run.actArr) run.status = 'arrived';
  else if (raw.nonPartito && !run.actDep && !det) run.status = 'planned';
  else if (run.actDep || det || raw.circolante) run.status = run.schedDep && now < run.schedDep - 30 * MIN && !run.actDep ? 'planned' : 'running';
  else run.status = 'planned';
  if (run.status === 'arrived') run.finalDelay = last?.delayArr ?? run.delay;

  run.maxDelay = Math.max(run.maxDelay ?? 0, run.delay ?? 0);
  recordDelay(run, now);
  computeEstimates(run);
  run.updatedAt = now;
  const changed = signature(run) !== before;
  if (changed) run.version++;
  return changed;
}

function signature(r: Run): string {
  return `${r.status}|${r.delay}|${r.stops.length}|${r.lastDet?.t}|${r.stops.filter((s) => s.actArr || s.actDep).length}|${r.cancelled}|${r.partial}`;
}

export function recordDelay(run: Run, now: number): void {
  if (run.status === 'planned' || run.status === 'cancelled') return;
  const lastSample = run.delaySeries[run.delaySeries.length - 1];
  if (!lastSample || lastSample[1] !== run.delay || now - lastSample[0] > 30 * MIN) {
    const s: DelaySample = [now, run.delay, run.lastDet?.name ?? null];
    run.delaySeries.push(s);
    run._newDelays.push(s);
    if (run.delaySeries.length > 400) run.delaySeries.splice(0, run.delaySeries.length - 400);
  }
}

/** Fills estArr/estDep on every stop: actual time when known, schedule + current delay otherwise. */
export function computeEstimates(run: Run): void {
  const D = (run.delay || 0) * MIN;
  let prev = Number.NEGATIVE_INFINITY;
  for (const s of run.stops) {
    if (s.cancelled) {
      s.estArr = s.estDep = null;
      continue;
    }
    let arr = s.actArr ?? (s.schedArr != null ? s.schedArr + D : null);
    let dep = s.actDep ?? (s.schedDep != null ? Math.max(s.schedDep, s.schedDep + D) : null);
    if (arr != null && !s.actArr && arr < prev) arr = prev;
    if (dep != null && !s.actDep && arr != null && dep < arr) dep = arr;
    if (arr == null) arr = dep;
    if (dep == null) dep = arr;
    s.estArr = arr;
    s.estDep = dep;
    if (dep != null) prev = Math.max(prev, dep);
  }
}

export function nextStopIndex(run: Run, now = Date.now()): number {
  for (let i = 0; i < run.stops.length; i++) {
    const s = run.stops[i] as Stop;
    if (s.cancelled || s.passed) continue;
    if ((s.estDep ?? s.estArr ?? 0) >= now - MIN) return i;
  }
  return -1;
}

const STATUS_CODE: Partial<Record<RunStatus, MetaStatus>> = { planned: 0, running: 1, arrived: 2, cancelled: 3 };

/** Compact metadata sent to browsers for the live layer. */
export function runMeta(run: Run, now = Date.now()): LiveMeta {
  const ni = nextStopIndex(run, now);
  const ns = ni >= 0 ? run.stops[ni] : null;
  const opi = operatorInfo(run.op);
  return {
    i: run.sid,
    id: run.id,
    n: run.num,
    c: run.cat,
    o: run.op,
    g: opi.group,
    on: run.originName,
    dn: run.destName,
    oc: run.originCode,
    dc: run.destCode,
    d: run.status === 'planned' ? run.delay || 0 : run.delay,
    s: STATUS_CODE[run.status] ?? 0,
    x: (run.cancelled ? 1 : 0) | (run.partial ? 2 : 0) | (run.deviated ? 4 : 0) | (run.src === 'italo' ? 8 : 0),
    sd: run.schedDep,
    sa: run.schedArr,
    ns: ns ? ns.name : null,
    nt: ns ? (ns.estArr ?? ns.estDep ?? null) : null,
    np: ns ? ns.platAct || ns.platSched : null,
    ld: run.lastDet?.name ?? null,
    lt: run.lastDet?.t ?? null,
    st: run.stops.map((s) => s.code).filter(Boolean),
    u: run.updatedAt,
  };
}
