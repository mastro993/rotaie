// A "run" is one train on one service day: e.g. FR 9515 Milano C.le → Salerno on 2026-12-15.
// This module turns ViaggiaTreno payloads into runs and estimates the times still to come.
import { categoryOf, operatorInfo } from './operators.js';
import { dateKey, midnight } from './time.js';

const MIN = 60000;

export function vtRunId(origin, number, dayMs) { return `VT:${origin}:${number}:${dateKey(dayMs + 3 * 3600000)}`; }

export function newRun(fields) {
  return {
    id: fields.id, src: fields.src || 'vt', num: String(fields.num), cat: fields.cat || 'REG', op: fields.op ?? null,
    date: fields.date, dayMs: fields.dayMs ?? (fields.date ? midnight(fields.date) : null),
    originCode: fields.originCode || null, originName: fields.originName || null,
    destCode: fields.destCode || null, destName: fields.destName || null,
    schedDep: fields.schedDep ?? null, schedArr: fields.schedArr ?? null, actDep: null, actArr: null,
    stops: [], delay: fields.delay ?? 0, maxDelay: fields.delay ?? 0, finalDelay: null,
    status: 'planned', cancelled: false, partial: false, deviated: false,
    lastDet: null, notes: [], orientation: null, duration: null,
    firstSeen: Date.now(), updatedAt: 0, polledAt: 0, nextPollAt: 0, errors: 0, finishedAt: null,
    delaySeries: [], _newDelays: [], detailed: false, version: 0,
  };
}

const textOf = (v) => {
  if (!v) return null;
  if (typeof v === 'string') return v.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() || null;
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join(' · ') || null;
  if (typeof v === 'object') return textOf(v.testo || v.descrizione || v.text || v.titolo || '');
  return null;
};

/** Updates `run` in place from an andamentoTreno payload. Returns true if something relevant changed. */
export function applyVT(run, raw, stations, now = Date.now()) {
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
  if (Array.isArray(raw.compOrientamento) && raw.compOrientamento[1] && raw.compOrientamento[1] !== '--') run.orientation = raw.compOrientamento[1];

  const tipo = raw.tipoTreno || 'PG';
  run.cancelled = raw.provvedimento === 1 || tipo === 'ST';
  run.partial = !run.cancelled && (raw.provvedimento === 2 || ['PP', 'SI', 'SF'].includes(tipo));
  run.deviated = tipo === 'DV' || raw.provvedimento === 3;

  const notes = [];
  for (const k of ['subTitle', 'motivoRitardoPrevalente', 'descrizioneVCO']) { const t = textOf(raw[k]); if (t) notes.push(t); }
  for (const k of ['provvedimenti', 'segnalazioni', 'anormalita']) { const t = textOf(raw[k]); if (t) notes.push(t); }
  if (run.cancelled) notes.unshift('Train cancelled');
  else if (run.partial) notes.unshift('Partially cancelled: some stops are not served');
  if (run.deviated) notes.unshift('Running on a diverted route');
  run.notes = [...new Set(notes)];

  const fermate = Array.isArray(raw.fermate) ? raw.fermate : [];
  if (fermate.length) {
    run.stops = fermate.map((f) => {
      stations.ensure(f.id, f.stazione);
      const actArr = f.arrivoReale || null;
      const actDep = f.partenzaReale || null;
      return {
        code: f.id, name: f.stazione,
        schedArr: f.arrivo_teorico || null, schedDep: f.partenza_teorica || null,
        actArr, actDep,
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
    if (!run.originCode) run.originCode = run.stops[0].code;
    if (!run.destCode) run.destCode = run.stops[run.stops.length - 1].code;
  }

  if (typeof raw.ritardo === 'number') run.delay = raw.ritardo;
  const det = raw.stazioneUltimoRilevamento && raw.stazioneUltimoRilevamento !== '--' ? raw.stazioneUltimoRilevamento : null;
  if (det && raw.oraUltimoRilevamento) {
    const st = stations.findByName(det);
    run.lastDet = { name: det, t: raw.oraUltimoRilevamento, code: st?.code || null, coord: st?.lat != null ? [st.lon, st.lat] : null };
  }

  const first = run.stops[0], last = run.stops[run.stops.length - 1];
  run.actDep = first?.actDep || null;
  run.actArr = last?.actArr || null;
  if (run.cancelled) run.status = 'cancelled';
  else if (raw.arrivato || run.actArr) run.status = 'arrived';
  else if (raw.nonPartito && !run.actDep && !det) run.status = 'planned';
  else if (run.actDep || det || raw.circolante) run.status = (run.schedDep && now < run.schedDep - 30 * MIN && !run.actDep) ? 'planned' : 'running';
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

function signature(r) {
  return `${r.status}|${r.delay}|${r.stops.length}|${r.lastDet?.t}|${r.stops.filter(s => s.actArr || s.actDep).length}|${r.cancelled}|${r.partial}`;
}

export function recordDelay(run, now) {
  if (run.status === 'planned' || run.status === 'cancelled') return;
  const lastSample = run.delaySeries[run.delaySeries.length - 1];
  if (!lastSample || lastSample[1] !== run.delay || now - lastSample[0] > 30 * MIN) {
    const place = run.lastDet?.name || null;
    const s = [now, run.delay, place];
    run.delaySeries.push(s);
    run._newDelays.push(s);
    if (run.delaySeries.length > 400) run.delaySeries.splice(0, run.delaySeries.length - 400);
  }
}

/** Fills estArr/estDep on every stop: actual time when known, schedule + current delay otherwise. */
export function computeEstimates(run) {
  const D = (run.delay || 0) * MIN;
  let prev = -Infinity;
  for (const s of run.stops) {
    if (s.cancelled) { s.estArr = s.estDep = null; continue; }
    let arr = s.actArr ?? (s.schedArr != null ? s.schedArr + D : null);
    let dep = s.actDep ?? (s.schedDep != null ? Math.max(s.schedDep, s.schedDep + D) : null);
    if (arr != null && !s.actArr && arr < prev) arr = prev;
    if (dep != null && !s.actDep && arr != null && dep < arr) dep = arr;
    if (arr == null) arr = dep;
    if (dep == null) dep = arr;
    s.estArr = arr; s.estDep = dep;
    if (dep != null) prev = Math.max(prev, dep);
  }
}

export function nextStopIndex(run, now = Date.now()) {
  for (let i = 0; i < run.stops.length; i++) {
    const s = run.stops[i];
    if (s.cancelled || s.passed) continue;
    if ((s.estDep ?? s.estArr ?? 0) >= now - MIN) return i;
  }
  return -1;
}

const STATUS_CODE = { planned: 0, running: 1, arrived: 2, cancelled: 3 };

/** Compact metadata sent to browsers for the live layer. */
export function runMeta(run, now = Date.now()) {
  const ni = nextStopIndex(run, now);
  const ns = ni >= 0 ? run.stops[ni] : null;
  const opi = operatorInfo(run.op);
  return {
    i: run.sid, id: run.id, n: run.num, c: run.cat, o: run.op, g: opi.group,
    on: run.originName, dn: run.destName, oc: run.originCode, dc: run.destCode,
    d: run.status === 'planned' ? (run.delay || 0) : run.delay,
    s: STATUS_CODE[run.status] ?? 0, x: (run.cancelled ? 1 : 0) | (run.partial ? 2 : 0) | (run.deviated ? 4 : 0) | (run.src === 'italo' ? 8 : 0),
    sd: run.schedDep, sa: run.schedArr,
    ns: ns ? ns.name : null, nt: ns ? (ns.estArr ?? ns.estDep) : null, np: ns ? (ns.platAct || ns.platSched) : null,
    ld: run.lastDet?.name || null, lt: run.lastDet?.t || null,
    st: run.stops.map(s => s.code).filter(Boolean),
    u: run.updatedAt,
  };
}
