// REST API used by the web page.
import { sendJson, sendError } from './http.js';
import { newRun, computeEstimates, runMeta, nextStopIndex } from './runs.js';
import { operatorInfo, OPERATORS, OPERATOR_GROUPS, CATEGORIES, CATEGORY_ORDER, ITALO_OP } from './operators.js';
import { today, dateKey, hm, midnight, weekdayIndex } from './time.js';
import { riskOf } from './analytics.js';
import { delayAt } from './positions.js';

const MIN = 60000;
const withTimeout = (p, ms, fallback) => Promise.race([p, new Promise(r => setTimeout(() => r(fallback), ms))]);

export function registerApi(router, ctx) {
  const { config, store, stations, live, vtCollector, italoCollector, vt, engine, analytics, replay, hub, sse, rail } = ctx;
  const q = (req) => new URL(req.url, 'http://x').searchParams;
  const intParam = (v, def, min, max) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def; };
  const dateParam = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : today());

  const stationOut = (code) => {
    const s = stations.get(code);
    return s ? { code: s.code, name: s.name, lon: s.lon, lat: s.lat } : { code, name: code, lon: null, lat: null };
  };

  // ---------- meta ----------
  router.add('GET', '/api/config', (req, res) => sendJson(req, res, {
    onTimeMin: config.onTimeMin, lateMin: config.lateMin, pushIntervalS: config.pushIntervalS,
    operators: OPERATORS, groups: OPERATOR_GROUPS, categories: CATEGORIES, categoryOrder: CATEGORY_ORDER,
    now: Date.now(), today: today(),
  }));

  router.add('GET', '/api/status', (req, res) => sendJson(req, res, {
    now: Date.now(), clients: sse.clients.size, runsInMemory: live.runs.size, stations: stations.size,
    vt: vtCollector.status(), italo: italoCollector ? italoCollector.status() : { state: 'disabled' },
    rail: rail.status, dbDays: store.get(`SELECT COUNT(DISTINCT date) n, MIN(date) first FROM runs`),
  }));

  router.add('GET', '/api/stations', (req, res) => sendJson(req, res, { stations: stations.compact() }, { cache: 'public, max-age=600' }));

  // ---------- live ----------
  router.add('GET', '/api/live', (req, res) => sendJson(req, res, hub.snapshot()));
  router.add('GET', '/api/stream', (req, res) => sse.open(req, res));

  // ---------- search ----------
  router.add('GET', '/api/search', async (req, res) => {
    const text = (q(req).get('q') || '').trim();
    const out = { trains: [], stations: [], history: [] };
    if (!text) return sendJson(req, res, out);
    const m = /^(?:([A-Za-z]{1,4})\s*)?(\d{1,5})$/.exec(text);
    if (m) {
      const num = m[2];
      const cat = m[1]?.toUpperCase();
      let hits = [...live.runs.values()].filter(r => r.num === num && (!cat || r.cat === cat));
      if (!hits.length && num.length >= 2) {
        await withTimeout(vtCollector.lookupNumber(num), 7000, []);
        hits = [...live.runs.values()].filter(r => r.num === num);
      }
      const prefix = [...live.runs.values()].filter(r => r.num !== num && r.num.startsWith(num)).slice(0, 8);
      const rank = { running: 0, planned: 1, arrived: 2, unknown: 3, cancelled: 4 };
      out.trains = [...hits, ...prefix].sort((a, b) => (a.num === num ? 0 : 1) - (b.num === num ? 0 : 1) || rank[a.status] - rank[b.status])
        .slice(0, 12).map(r => runMeta(r));
      out.history = store.all(`SELECT num, cat, op, origin_name origin, dest_name dest, COUNT(*) runs, MAX(date) last FROM runs WHERE num = ? GROUP BY num, origin_code, dest_code ORDER BY last DESC LIMIT 5`, num);
    }
    out.stations = stations.search(text, 8).map(s => ({ code: s.code, name: s.name, lon: s.lon, lat: s.lat, weight: stations.weight(s.code) }));
    sendJson(req, res, out);
  });

  // ---------- train ----------
  const loadRun = (id) => {
    const mem = live.get(id);
    if (mem) return { run: mem, live: true };
    const db = store.loadRun(id);
    if (!db) return null;
    const row = db.row;
    const run = newRun({
      id: row.id, src: row.src, num: row.num, cat: row.cat, op: row.op, date: row.date,
      originCode: row.origin_code, originName: row.origin_name, destCode: row.dest_code, destName: row.dest_name,
      schedDep: row.sched_dep, schedArr: row.sched_arr, delay: row.final_delay ?? row.delay ?? 0,
    });
    Object.assign(run, { status: row.status, cancelled: !!row.cancelled, partial: !!row.partial, maxDelay: row.max_delay, finalDelay: row.final_delay, updatedAt: row.updated, actDep: row.act_dep, actArr: row.act_arr });
    try { run.notes = row.notes ? JSON.parse(row.notes) : []; } catch { run.notes = []; }
    run.stops = db.stops.map(s => ({
      code: s.code, name: s.name, schedArr: s.sched_arr, schedDep: s.sched_dep, actArr: s.act_arr, actDep: s.act_dep,
      delayArr: s.delay_arr, delayDep: s.delay_dep, platSched: s.plat_sched, platAct: s.plat_act, kind: s.kind,
      cancelled: !!s.cancelled, passed: !!(s.act_arr || s.act_dep),
    }));
    run.delaySeries = db.delays.map(d => [d.t, d.delay, d.place]);
    run.detailed = true;
    computeEstimates(run);
    return { run, live: false };
  };

  const trainDetails = (run, isLive, t) => {
    const opi = operatorInfo(run.op);
    const geo = engine.routeGeometry(run, t);
    const hist = analytics.train(run.num, { days: 30 });
    const ni = isLive ? nextStopIndex(run, t) : -1;
    return {
      id: run.id, sid: run.sid ?? null, src: run.src, live: isLive, num: run.num, cat: run.cat, catName: CATEGORIES[run.cat] || run.cat,
      op: run.op, operator: opi.name, division: opi.division, group: opi.group,
      date: run.date, status: run.status, cancelled: run.cancelled, partial: run.partial, deviated: run.deviated,
      origin: { code: run.originCode, name: run.originName }, dest: { code: run.destCode, name: run.destName },
      schedDep: run.schedDep, schedArr: run.schedArr, delay: isLive ? run.delay : delayAt(run, t) ?? run.delay, maxDelay: run.maxDelay, finalDelay: run.finalDelay,
      notes: run.notes, orientation: run.orientation, duration: run.duration,
      lastDet: run.lastDet ? { name: run.lastDet.name, t: run.lastDet.t } : null,
      updatedAt: run.updatedAt, nextStop: ni,
      stops: run.stops.map(s => {
        const c = stations.coord(s.code);
        return {
          code: s.code, name: s.name, lon: c?.[0] ?? null, lat: c?.[1] ?? null,
          schedArr: s.schedArr, schedDep: s.schedDep, actArr: s.actArr, actDep: s.actDep, estArr: s.estArr, estDep: s.estDep,
          delayArr: s.delayArr, delayDep: s.delayDep, platSched: s.platSched, platAct: s.platAct, kind: s.kind,
          cancelled: s.cancelled, passed: s.passed, tpl: !!s.tpl,
        };
      }),
      delaySeries: run.delaySeries.map(d => [d[0], d[1], d[2] ?? null]),
      geometry: { coords: geo.coords.map(c => [+c[0].toFixed(5), +c[1].toFixed(5)]), pos: geo.pos },
      history: { summary: hist.summary, recent: hist.runs.slice(-30).map(r => ({ date: r.date, d: r.finalDelay, c: r.cancelled, s: r.status })) },
    };
  };

  router.add('GET', '/api/train/:id', (req, res, { id }) => {
    const hit = loadRun(id);
    if (!hit) return sendError(req, res, 404, 'Train not found');
    const t = Number(q(req).get('t')) || Date.now();
    sendJson(req, res, trainDetails(hit.run, hit.live, hit.live ? Date.now() : t));
  });

  router.add('GET', '/api/train-number/:num', (req, res, { num }) => {
    sendJson(req, res, analytics.train(num, { days: intParam(q(req).get('days'), 30, 1, 365) }));
  });

  // ---------- stations ----------
  const boardCache = new Map();
  const mapBoardItem = (x, kind) => {
    const runId = x.codOrigine && x.numeroTreno && x.dataPartenzaTreno ? `VT:${x.codOrigine}:${x.numeroTreno}:${dateKey(x.dataPartenzaTreno + 3 * 3600000)}` : null;
    const mem = runId ? live.get(runId) : null;
    return {
      runId, sid: mem?.sid ?? null, num: String(x.numeroTreno), cat: (String(x.compNumeroTreno || '').trim().split(/\s+/)[0]) || x.categoria || 'REG',
      op: x.codiceCliente, other: kind === 'dep' ? x.destinazione : x.origine,
      sched: kind === 'dep' ? x.orarioPartenza : x.orarioArrivo, delay: x.ritardo ?? 0,
      platSched: kind === 'dep' ? x.binarioProgrammatoPartenzaDescrizione : x.binarioProgrammatoArrivoDescrizione,
      platAct: kind === 'dep' ? x.binarioEffettivoPartenzaDescrizione : x.binarioEffettivoArrivoDescrizione,
      inStation: !!x.inStazione,
      done: !x.nonPartito && ((kind === 'dep' ? x.orarioPartenza : x.orarioArrivo) || 0) + (x.ritardo || 0) * MIN < Date.now() - MIN,
      cancelled: x.provvedimento === 1, notStarted: !!x.nonPartito,
    };
  };

  router.add('GET', '/api/station/:code/board', async (req, res, { code }) => {
    const cached = boardCache.get(code);
    if (cached && Date.now() - cached.t < 45000) return sendJson(req, res, cached.v);
    const st = stations.get(code);
    const out = { station: stationOut(code), departures: [], arrivals: [], t: Date.now() };
    if (st && st.src !== 'italo') {
      const [d, a] = await Promise.all([
        vt.departures(code, Date.now(), 0).catch(() => null),
        vt.arrivals(code, Date.now(), 0).catch(() => null),
      ]);
      out.departures = (Array.isArray(d) ? d : []).map(x => mapBoardItem(x, 'dep'));
      out.arrivals = (Array.isArray(a) ? a : []).map(x => mapBoardItem(x, 'arr'));
    }
    // Italo trains calling here (from the Italo collector), within -15/+90 minutes
    const now = Date.now();
    for (const r of live.runs.values()) {
      if (r.src !== 'italo') continue;
      const i = r.stops.findIndex(s => s.code === code);
      if (i < 0) continue;
      const s = r.stops[i];
      const base = { runId: r.id, sid: r.sid, num: r.num, cat: 'ITA', op: ITALO_OP, delay: r.delay, platSched: s.platSched, platAct: s.platAct, cancelled: false, inStation: false };
      if (s.schedDep && s.schedDep > now - 15 * MIN && s.schedDep < now + 90 * MIN) out.departures.push({ ...base, other: r.destName, sched: s.schedDep, done: !!s.actDep });
      if (s.schedArr && s.schedArr > now - 15 * MIN && s.schedArr < now + 90 * MIN) out.arrivals.push({ ...base, other: r.originName, sched: s.schedArr, done: !!s.actArr });
    }
    out.departures.sort((a, b) => a.sched - b.sched); out.arrivals.sort((a, b) => a.sched - b.sched);
    boardCache.set(code, { t: Date.now(), v: out });
    if (boardCache.size > 200) boardCache.delete(boardCache.keys().next().value);
    sendJson(req, res, out);
  });

  router.add('GET', '/api/station/:code', (req, res, { code }) => {
    const days = intParam(q(req).get('days'), 14, 1, 365);
    const st = stations.get(code);
    if (!st) return sendError(req, res, 404, 'Station not found');
    const heading = [];
    const now = Date.now();
    for (const r of live.runs.values()) {
      if (r.status !== 'running') continue;
      const s = r.stops.find(x => x.code === code && !x.passed && !x.cancelled);
      const eta = s ? (s.estArr ?? s.estDep) : null;
      if (eta != null && eta >= now - 2 * MIN && eta - now < 60 * MIN) heading.push({ ...runMeta(r, now), eta: s.estArr ?? s.estDep });
    }
    heading.sort((a, b) => a.eta - b.eta);
    sendJson(req, res, { station: { ...stationOut(code), weight: stations.weight(code) }, stats: analytics.station(code, { days }), heading: heading.slice(0, 30) });
  });

  // ---------- performance ----------
  router.add('GET', '/api/overview', (req, res) => {
    const date = dateParam(q(req).get('date'));
    const ov = analytics.overview(date);
    let now = null;
    if (date === today()) {
      const running = [...live.runs.values()].filter(r => r.status === 'running');
      const delays = running.map(r => r.delay || 0);
      now = {
        running: running.length, planned: [...live.runs.values()].filter(r => r.status === 'planned').length,
        onTime: delays.length ? Math.round(delays.filter(d => d <= config.onTimeMin).length / delays.length * 1000) / 10 : null,
        late15: delays.filter(d => d > config.lateMin).length,
        avg: delays.length ? Math.round(delays.reduce((a, b) => a + Math.max(0, b), 0) / delays.length * 10) / 10 : null,
        network: vtCollector.net,
        worstNow: running.sort((a, b) => (b.delay || 0) - (a.delay || 0)).slice(0, 12).map(r => runMeta(r)),
      };
    }
    sendJson(req, res, { ...ov, now });
  });

  router.add('GET', '/api/trend', (req, res) => sendJson(req, res, { days: analytics.trend(intParam(q(req).get('days'), 30, 2, 365)) }));
  router.add('GET', '/api/routes', (req, res) => sendJson(req, res, { routes: analytics.routes({ days: intParam(q(req).get('days'), 7, 1, 365) }) }));

  router.add('GET', '/api/segments', (req, res) => {
    const sp = q(req);
    const days = intParam(sp.get('days'), 7, 1, 120);
    sendJson(req, res, analytics.segments({ days, minN: intParam(sp.get('min'), days <= 1 ? 2 : 5, 1, 100) }), { cache: 'max-age=120' });
  });

  router.add('GET', '/api/corridor', (req, res) => {
    const sp = q(req);
    const from = sp.get('from'), to = sp.get('to');
    if (!from || !to) return sendError(req, res, 400, 'from and to are required');
    const c = analytics.corridor(stations.canonical(from), stations.canonical(to), { days: intParam(sp.get('days'), 28, 1, 365) });
    sendJson(req, res, { ...c, fromStation: stationOut(from), toStation: stationOut(to) });
  });

  // ---------- trip planner ----------
  router.add('GET', '/api/trip', async (req, res) => {
    const sp = q(req);
    const from = stations.canonical(sp.get('from') || ''), to = stations.canonical(sp.get('to') || '');
    if (!from || !to) return sendError(req, res, 400, 'from and to are required');
    const date = dateParam(sp.get('date'));
    const time = /^\d{2}:\d{2}$/.test(sp.get('time') || '') ? sp.get('time') : (date === today() ? hm(Date.now()) : '06:00');
    const days = intParam(sp.get('days'), 28, 7, 180);
    const corr = analytics.corridor(from, to, { days });
    const wd = weekdayIndex(date);
    const [hh, mm] = time.split(':').map(Number);
    const startMin = hh * 60 + mm;

    // Trains known to serve from→to, from history.
    const byKey = new Map();
    for (const t of corr.trains) {
      const observedDays = t.weekdays.reduce((a, b) => a + b, 0);
      byKey.set(`${t.src}:${t.num}`, {
        ...t, likelyRuns: t.weekdays[wd] > 0 || observedDays < 3, live: null,
      });
    }
    // Today's runs in memory (live status).
    if (date === today()) {
      const now = Date.now();
      for (const r of live.runs.values()) {
        const ia = r.stops.findIndex(s => s.code === from && !s.cancelled);
        if (ia < 0) continue;
        const ib = r.stops.findIndex((s, i) => i > ia && s.code === to);
        if (ib < 0) continue;
        const A = r.stops[ia], B = r.stops[ib];
        const key = `${r.src}:${r.num}`;
        const entry = byKey.get(key) || {
          num: r.num, cat: r.cat, op: r.op, src: r.src, origin: r.originName, dest: r.destName,
          dep: hm(A.schedDep), arr: hm(B.schedArr), depMin: Math.round((A.schedDep - midnight(date)) / MIN), duration: B.schedArr && A.schedDep ? Math.round((B.schedArr - A.schedDep) / MIN) : null,
          stats: null, risk: riskOf(null), likelyRuns: true, weekdays: null,
        };
        entry.live = {
          runId: r.id, sid: r.sid, status: r.status, delay: r.delay, cancelled: r.cancelled || A.cancelled || B.cancelled,
          depSched: A.schedDep, depEst: A.estDep, depAct: A.actDep, platform: A.platAct || A.platSched,
          arrSched: B.schedArr, arrEst: B.estArr, arrAct: B.actArr, departed: !!A.actDep || (A.passed ?? false),
        };
        entry.likelyRuns = true;
        entry.dep = hm(A.schedDep); entry.arr = hm(B.schedArr); entry.depMin = Math.round((A.schedDep - midnight(date)) / MIN);
        byKey.set(key, entry);
      }
      void now;
    }
    let trains = [...byKey.values()].filter(t => t.depMin != null && t.depMin >= startMin - 30 && t.likelyRuns);
    trains.sort((a, b) => a.depMin - b.depMin);
    trains = trains.slice(0, 40);

    // Official solutions with connections (best effort; ViaggiaTreno may not answer).
    let solutions = null;
    try {
      const raw = await withTimeout(vt.solutions(from, to, `${date}T${time}:00`), 6000, null);
      if (raw && Array.isArray(raw.soluzioni)) {
        solutions = raw.soluzioni.slice(0, 12).map(s => ({
          duration: s.durata || null,
          legs: (s.vehicles || []).map(v => {
            const legFrom = stations.findByName(v.origine)?.code || null;
            const legTo = stations.findByName(v.destinazione)?.code || null;
            let stats = null;
            if (legFrom && legTo) {
              const c = analytics.corridor(legFrom, legTo, { days });
              stats = c.trains.find(t => String(t.num) === String(v.numeroTreno))?.stats || null;
            }
            return {
              num: String(v.numeroTreno || ''), cat: v.categoriaDescrizione || v.categoria || '', from: v.origine, to: v.destinazione,
              fromCode: legFrom, toCode: legTo, dep: v.orarioPartenza, arr: v.orarioArrivo, stats, risk: riskOf(stats),
            };
          }),
        }));
      }
    } catch { solutions = null; }

    sendJson(req, res, {
      from: stationOut(from), to: stationOut(to), date, time, days,
      summary: corr.summary, byHour: corr.byHour, trains, solutions,
    });
  });

  // ---------- replay ----------
  router.add('GET', '/api/replay', (req, res) => {
    const t = Number(q(req).get('t'));
    if (!Number.isFinite(t)) return sendError(req, res, 400, 't (epoch ms) is required');
    sendJson(req, res, replay.at(t));
  });
}
