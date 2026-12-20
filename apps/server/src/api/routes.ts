// REST API used by the web page. Every handler returns a type from @rotaie/shared.
import {
  type BoardItem,
  CATEGORIES,
  CATEGORY_ORDER,
  type ConfigResponse,
  type CorridorResponse,
  type DateKey,
  dateKey,
  HOUR,
  hm,
  ITALO_OP,
  isDateKey,
  type LiveSnapshot,
  MIN,
  midnight,
  type NowStats,
  OPERATOR_GROUPS,
  OPERATORS,
  type Overview,
  operatorInfo,
  type ReplayFrame,
  type RoutesResponse,
  type RunStatus,
  type SearchResponse,
  type SegmentsResponse,
  type StationBoard,
  type StationInfo,
  type StationRef,
  type StationsResponse,
  type StatusResponse,
  type TrainDetail,
  type TrainNumberHistory,
  type TrendResponse,
  type TripResponse,
  type TripTrain,
  today,
  weekdayIndex,
} from '@rotaie/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { riskOf } from '../analytics';
import type { AppContext } from '../context';
import { delayAt } from '../positions';
import { computeEstimates, nextStopIndex, type Run, runFromRow, runMeta, stopFromRow } from '../runs';
import type { VTBoardItem } from '../upstream/viaggiatreno';

/** An error with an HTTP status, turned into `{ error }` by the app's error handler. */
export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const withTimeout = <T, F>(p: Promise<T>, ms: number, fallback: F): Promise<T | F> =>
  Promise.race([p, new Promise<F>((r) => setTimeout(() => r(fallback), ms))]);

// ---------- query parameters (invalid values fall back to the default, like before) ----------
const int = (def: number, min: number, max: number) =>
  z.coerce
    .number()
    .int()
    .catch(def)
    .default(def)
    .transform((n) => Math.max(min, Math.min(max, n)));
const date = z
  .string()
  .optional()
  .transform((v): DateKey => (isDateKey(v) ? v : today()));
const code = z.string().trim().min(1);

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value);
  if (!r.success) throw new ApiError(400, r.error.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`).join('; '));
  return r.data;
}

const RANK: Record<RunStatus, number> = { running: 0, planned: 1, arrived: 2, unknown: 3, cancelled: 4 };

export const registerRoutes: FastifyPluginAsync<{ ctx: AppContext }> = async (app, { ctx }) => {
  const { config, store, stations, live, vtCollector, italoCollector, vt, engine, analytics, replay, hub, sse, rail } = ctx;

  const stationOut = (c: string): StationRef => {
    const s = stations.get(c);
    return s ? { code: s.code, name: s.name, lon: s.lon, lat: s.lat } : { code: c, name: c, lon: null, lat: null };
  };

  // ---------- meta ----------
  app.get(
    '/config',
    async (): Promise<ConfigResponse> => ({
      onTimeMin: config.onTimeMin,
      lateMin: config.lateMin,
      pushIntervalS: config.pushIntervalS,
      operators: OPERATORS,
      groups: OPERATOR_GROUPS,
      categories: CATEGORIES,
      categoryOrder: CATEGORY_ORDER,
      now: Date.now(),
      today: today(),
    }),
  );

  app.get(
    '/status',
    async (): Promise<StatusResponse> => ({
      now: Date.now(),
      clients: sse.clients.size,
      runsInMemory: live.runs.size,
      stations: stations.size,
      vt: vtCollector.status(),
      italo: italoCollector ? italoCollector.status() : { state: 'disabled' },
      rail: { ...rail.status },
      dbDays: store.get<{ n: number; first: DateKey | null }>('SELECT COUNT(DISTINCT date) n, MIN(date) first FROM runs'),
    }),
  );

  app.get('/stations', async (_req, reply): Promise<StationsResponse> => {
    reply.header('Cache-Control', 'public, max-age=600');
    return { stations: stations.compact() };
  });

  // ---------- live ----------
  app.get('/live', async (): Promise<LiveSnapshot> => hub.snapshot());
  app.get('/stream', (req, reply) => {
    reply.hijack();
    sse.open(req.raw, reply.raw);
  });

  // ---------- search ----------
  app.get('/search', async (req): Promise<SearchResponse> => {
    const { q: text } = parse(z.object({ q: z.string().trim().default('') }), req.query);
    const out: SearchResponse = { trains: [], stations: [], history: [] };
    if (!text) return out;
    const m = /^(?:([A-Za-z]{1,4})\s*)?(\d{1,5})$/.exec(text);
    if (m) {
      const num = m[2] as string;
      const cat = m[1]?.toUpperCase();
      const all = () => [...live.runs.values()];
      let hits = all().filter((r) => r.num === num && (!cat || r.cat === cat));
      if (!hits.length && num.length >= 2) {
        await withTimeout(vtCollector.lookupNumber(num), 7000, []);
        hits = all().filter((r) => r.num === num);
      }
      const prefix = all()
        .filter((r) => r.num !== num && r.num.startsWith(num))
        .slice(0, 8);
      out.trains = [...hits, ...prefix]
        .sort((a, b) => (a.num === num ? 0 : 1) - (b.num === num ? 0 : 1) || RANK[a.status] - RANK[b.status])
        .slice(0, 12)
        .map((r) => runMeta(r));
      out.history = store.all<SearchResponse['history'][number]>(
        'SELECT num, cat, op, origin_name origin, dest_name dest, COUNT(*) runs, MAX(date) last FROM runs WHERE num = ? GROUP BY num, origin_code, dest_code ORDER BY last DESC LIMIT 5',
        num,
      );
    }
    out.stations = stations.search(text, 8).map((s) => ({ code: s.code, name: s.name, lon: s.lon, lat: s.lat, weight: stations.weight(s.code) }));
    return out;
  });

  // ---------- train ----------
  const loadRun = (id: string): { run: Run; live: boolean } | null => {
    const mem = live.get(id);
    if (mem) return { run: mem, live: true };
    const db = store.loadRun(id);
    if (!db) return null;
    const row = db.row;
    const run = runFromRow(row);
    Object.assign(run, {
      status: row.status,
      cancelled: !!row.cancelled,
      partial: !!row.partial,
      maxDelay: row.max_delay ?? 0,
      finalDelay: row.final_delay,
      updatedAt: row.updated ?? 0,
      actDep: row.act_dep,
      actArr: row.act_arr,
    });
    try {
      run.notes = row.notes ? (JSON.parse(row.notes) as string[]) : [];
    } catch {
      run.notes = [];
    }
    run.stops = db.stops.map(stopFromRow);
    run.delaySeries = db.delays.map((d) => [d.t, d.delay, d.place]);
    run.detailed = true;
    computeEstimates(run);
    return { run, live: false };
  };

  const trainDetails = (run: Run, isLive: boolean, t: number): TrainDetail => {
    const opi = operatorInfo(run.op);
    const geo = engine.routeGeometry(run, t);
    const hist = analytics.train(run.num, { days: 30 });
    const ni = isLive ? nextStopIndex(run, t) : -1;
    return {
      id: run.id,
      sid: run.sid || null,
      src: run.src,
      live: isLive,
      num: run.num,
      cat: run.cat,
      catName: CATEGORIES[run.cat] ?? run.cat,
      op: run.op,
      operator: opi.name,
      division: opi.division,
      group: opi.group,
      date: run.date,
      status: run.status,
      cancelled: run.cancelled,
      partial: run.partial,
      deviated: run.deviated,
      origin: { code: run.originCode, name: run.originName },
      dest: { code: run.destCode, name: run.destName },
      schedDep: run.schedDep,
      schedArr: run.schedArr,
      delay: isLive ? run.delay : (delayAt(run, t) ?? run.delay),
      maxDelay: run.maxDelay,
      finalDelay: run.finalDelay,
      notes: run.notes,
      orientation: run.orientation,
      duration: run.duration,
      lastDet: run.lastDet ? { name: run.lastDet.name, t: run.lastDet.t } : null,
      updatedAt: run.updatedAt,
      nextStop: ni,
      stops: run.stops.map((s) => {
        const c = stations.coord(s.code);
        return {
          code: s.code,
          name: s.name,
          lon: c?.[0] ?? null,
          lat: c?.[1] ?? null,
          schedArr: s.schedArr,
          schedDep: s.schedDep,
          actArr: s.actArr,
          actDep: s.actDep,
          estArr: s.estArr ?? null,
          estDep: s.estDep ?? null,
          delayArr: s.delayArr,
          delayDep: s.delayDep,
          platSched: s.platSched,
          platAct: s.platAct,
          kind: s.kind,
          cancelled: s.cancelled,
          passed: s.passed,
          tpl: !!s.tpl,
        };
      }),
      delaySeries: run.delaySeries.map((d) => [d[0], d[1], d[2] ?? null]),
      geometry: { coords: geo.coords.map((c): [number, number] => [+c[0].toFixed(5), +c[1].toFixed(5)]), pos: geo.pos },
      history: {
        summary: hist.summary,
        recent: hist.runs.slice(-30).map((r) => ({ date: r.date, d: r.finalDelay, c: r.cancelled, s: r.status })),
      },
    };
  };

  app.get('/train/:id', async (req): Promise<TrainDetail> => {
    const { id } = parse(z.object({ id: code }), req.params);
    const { t } = parse(z.object({ t: z.coerce.number().finite().optional().catch(undefined) }), req.query);
    const hit = loadRun(id);
    if (!hit) throw new ApiError(404, 'Train not found');
    return trainDetails(hit.run, hit.live, hit.live ? Date.now() : (t ?? Date.now()));
  });

  app.get('/train-number/:num', async (req): Promise<TrainNumberHistory> => {
    const { num } = parse(z.object({ num: code }), req.params);
    const { days } = parse(z.object({ days: int(30, 1, 365) }), req.query);
    return analytics.train(num, { days });
  });

  // ---------- stations ----------
  const boardCache = new Map<string, { t: number; v: StationBoard }>();
  const mapBoardItem = (x: VTBoardItem, kind: 'dep' | 'arr'): BoardItem => {
    const runId =
      x.codOrigine && x.numeroTreno && x.dataPartenzaTreno ? `VT:${x.codOrigine}:${x.numeroTreno}:${dateKey(x.dataPartenzaTreno + 3 * HOUR)}` : null;
    const mem = runId ? live.get(runId) : null;
    const sched = (kind === 'dep' ? x.orarioPartenza : x.orarioArrivo) ?? 0;
    return {
      runId,
      sid: mem?.sid ?? null,
      num: String(x.numeroTreno),
      cat:
        String(x.compNumeroTreno ?? '')
          .trim()
          .split(/\s+/)[0] ||
        x.categoria ||
        'REG',
      op: x.codiceCliente ?? null,
      other: (kind === 'dep' ? x.destinazione : x.origine) ?? null,
      sched,
      delay: x.ritardo ?? 0,
      platSched: (kind === 'dep' ? x.binarioProgrammatoPartenzaDescrizione : x.binarioProgrammatoArrivoDescrizione) ?? null,
      platAct: (kind === 'dep' ? x.binarioEffettivoPartenzaDescrizione : x.binarioEffettivoArrivoDescrizione) ?? null,
      inStation: !!x.inStazione,
      done: !x.nonPartito && sched + (x.ritardo || 0) * MIN < Date.now() - MIN,
      cancelled: x.provvedimento === 1,
      notStarted: !!x.nonPartito,
    };
  };

  app.get('/station/:code/board', async (req): Promise<StationBoard> => {
    const { code: c } = parse(z.object({ code }), req.params);
    const cached = boardCache.get(c);
    if (cached && Date.now() - cached.t < 45000) return cached.v;
    const st = stations.get(c);
    const out: StationBoard = { station: stationOut(c), departures: [], arrivals: [], t: Date.now() };
    if (st && st.src !== 'italo') {
      const [d, a] = await Promise.all([vt.departures(c, Date.now(), 0).catch(() => null), vt.arrivals(c, Date.now(), 0).catch(() => null)]);
      out.departures = (Array.isArray(d) ? d : []).map((x) => mapBoardItem(x, 'dep'));
      out.arrivals = (Array.isArray(a) ? a : []).map((x) => mapBoardItem(x, 'arr'));
    }
    // Italo trains calling here (from the Italo collector), within -15/+90 minutes
    const now = Date.now();
    for (const r of live.runs.values()) {
      if (r.src !== 'italo') continue;
      const s = r.stops.find((x) => x.code === c);
      if (!s) continue;
      const base = {
        runId: r.id,
        sid: r.sid,
        num: r.num,
        cat: 'ITA',
        op: ITALO_OP,
        delay: r.delay,
        platSched: s.platSched,
        platAct: s.platAct,
        cancelled: false,
        inStation: false,
      };
      if (s.schedDep && s.schedDep > now - 15 * MIN && s.schedDep < now + 90 * MIN)
        out.departures.push({ ...base, other: r.destName, sched: s.schedDep, done: !!s.actDep });
      if (s.schedArr && s.schedArr > now - 15 * MIN && s.schedArr < now + 90 * MIN)
        out.arrivals.push({ ...base, other: r.originName, sched: s.schedArr, done: !!s.actArr });
    }
    out.departures.sort((a, b) => a.sched - b.sched);
    out.arrivals.sort((a, b) => a.sched - b.sched);
    boardCache.set(c, { t: Date.now(), v: out });
    if (boardCache.size > 200) {
      const oldest = boardCache.keys().next().value;
      if (oldest !== undefined) boardCache.delete(oldest);
    }
    return out;
  });

  app.get('/station/:code', async (req): Promise<StationInfo> => {
    const { code: c } = parse(z.object({ code }), req.params);
    const { days } = parse(z.object({ days: int(14, 1, 365) }), req.query);
    if (!stations.get(c)) throw new ApiError(404, 'Station not found');
    const heading: StationInfo['heading'] = [];
    const now = Date.now();
    for (const r of live.runs.values()) {
      if (r.status !== 'running') continue;
      const s = r.stops.find((x) => x.code === c && !x.passed && !x.cancelled);
      const eta = s ? (s.estArr ?? s.estDep ?? null) : null;
      if (eta != null && eta >= now - 2 * MIN && eta - now < 60 * MIN) heading.push({ ...runMeta(r, now), eta });
    }
    heading.sort((a, b) => a.eta - b.eta);
    return { station: { ...stationOut(c), weight: stations.weight(c) }, stats: analytics.station(c, { days }), heading: heading.slice(0, 30) };
  });

  // ---------- performance ----------
  app.get('/overview', async (req): Promise<Overview> => {
    const { date: d } = parse(z.object({ date }), req.query);
    const ov = analytics.overview(d);
    let now: NowStats | null = null;
    if (d === today()) {
      const all = [...live.runs.values()];
      const running = all.filter((r) => r.status === 'running');
      const delays = running.map((r) => r.delay || 0);
      now = {
        running: running.length,
        planned: all.filter((r) => r.status === 'planned').length,
        onTime: delays.length ? Math.round((delays.filter((x) => x <= config.onTimeMin).length / delays.length) * 1000) / 10 : null,
        late15: delays.filter((x) => x > config.lateMin).length,
        avg: delays.length ? Math.round((delays.reduce((a, b) => a + Math.max(0, b), 0) / delays.length) * 10) / 10 : null,
        network: vtCollector.net,
        worstNow: running
          .sort((a, b) => (b.delay || 0) - (a.delay || 0))
          .slice(0, 12)
          .map((r) => runMeta(r)),
      };
    }
    return { ...ov, now };
  });

  app.get('/trend', async (req): Promise<TrendResponse> => {
    const { days } = parse(z.object({ days: int(30, 2, 365) }), req.query);
    return { days: analytics.trend(days) };
  });

  app.get('/routes', async (req): Promise<RoutesResponse> => {
    const { days } = parse(z.object({ days: int(7, 1, 365) }), req.query);
    return { routes: analytics.routes({ days }) };
  });

  app.get('/segments', async (req, reply): Promise<SegmentsResponse> => {
    const q = parse(z.object({ days: int(7, 1, 120), min: z.coerce.number().int().optional().catch(undefined) }), req.query);
    const minN = Math.max(1, Math.min(100, q.min ?? (q.days <= 1 ? 2 : 5)));
    reply.header('Cache-Control', 'max-age=120');
    return analytics.segments({ days: q.days, minN });
  });

  const fromTo = z.object({ from: z.string().trim().default(''), to: z.string().trim().default('') });

  app.get('/corridor', async (req): Promise<CorridorResponse> => {
    const q = parse(fromTo.extend({ days: int(28, 1, 365) }), req.query);
    if (!q.from || !q.to) throw new ApiError(400, 'from and to are required');
    const c = analytics.corridor(stations.canonical(q.from), stations.canonical(q.to), { days: q.days });
    return { ...c, fromStation: stationOut(q.from), toStation: stationOut(q.to) };
  });

  // ---------- trip planner ----------
  app.get('/trip', async (req): Promise<TripResponse> => {
    const q = parse(fromTo.extend({ date, time: z.string().optional(), days: int(28, 7, 180) }), req.query);
    const from = stations.canonical(q.from);
    const to = stations.canonical(q.to);
    if (!from || !to) throw new ApiError(400, 'from and to are required');
    const d = q.date;
    const time = q.time && /^\d{2}:\d{2}$/.test(q.time) ? q.time : d === today() ? (hm(Date.now()) as string) : '06:00';
    const days = q.days;
    const corr = analytics.corridor(from, to, { days });
    const wd = weekdayIndex(d);
    const [hh, mm] = time.split(':').map(Number) as [number, number];
    const startMin = hh * 60 + mm;
    const minutesFrom = (ms: number | null) => (ms == null ? null : Math.round((ms - midnight(d)) / MIN));

    // Trains known to serve from→to, from history.
    const byKey = new Map<string, TripTrain>();
    for (const t of corr.trains) {
      const observedDays = t.weekdays.reduce((a, b) => a + b, 0);
      byKey.set(`${t.src}:${t.num}`, { ...t, likelyRuns: (t.weekdays[wd] ?? 0) > 0 || observedDays < 3, live: null });
    }
    // Today's runs in memory (live status).
    if (d === today()) {
      for (const r of live.runs.values()) {
        const ia = r.stops.findIndex((s) => s.code === from && !s.cancelled);
        if (ia < 0) continue;
        const ib = r.stops.findIndex((s, i) => i > ia && s.code === to);
        if (ib < 0) continue;
        const A = r.stops[ia]!;
        const B = r.stops[ib]!;
        const key = `${r.src}:${r.num}`;
        const entry: TripTrain = byKey.get(key) ?? {
          num: r.num,
          cat: r.cat,
          op: r.op,
          src: r.src,
          origin: r.originName,
          dest: r.destName,
          dep: hm(A.schedDep),
          arr: hm(B.schedArr),
          depMin: minutesFrom(A.schedDep),
          duration: B.schedArr && A.schedDep ? Math.round((B.schedArr - A.schedDep) / MIN) : null,
          weekdays: null,
          stats: null,
          risk: riskOf(null),
          likelyRuns: true,
          live: null,
        };
        entry.live = {
          runId: r.id,
          sid: r.sid,
          status: r.status,
          delay: r.delay,
          cancelled: r.cancelled || A.cancelled || B.cancelled,
          depSched: A.schedDep,
          depEst: A.estDep ?? null,
          depAct: A.actDep,
          platform: A.platAct || A.platSched,
          arrSched: B.schedArr,
          arrEst: B.estArr ?? null,
          arrAct: B.actArr,
          departed: !!A.actDep || A.passed,
        };
        entry.likelyRuns = true;
        entry.dep = hm(A.schedDep);
        entry.arr = hm(B.schedArr);
        entry.depMin = minutesFrom(A.schedDep);
        byKey.set(key, entry);
      }
    }
    const trains = [...byKey.values()]
      .filter((t) => t.depMin != null && t.depMin >= startMin - 30 && t.likelyRuns)
      .sort((a, b) => (a.depMin ?? 0) - (b.depMin ?? 0))
      .slice(0, 40);

    // Official solutions with connections (best effort; ViaggiaTreno may not answer).
    let solutions: TripResponse['solutions'] = null;
    try {
      const raw = await withTimeout(vt.solutions(from, to, `${d}T${time}:00`), 6000, null);
      if (raw && Array.isArray(raw.soluzioni)) {
        solutions = raw.soluzioni.slice(0, 12).map((s) => ({
          duration: s.durata || null,
          legs: (s.vehicles ?? []).map((v) => {
            const legFrom = stations.findByName(v.origine)?.code ?? null;
            const legTo = stations.findByName(v.destinazione)?.code ?? null;
            let stats = null;
            if (legFrom && legTo) {
              const c = analytics.corridor(legFrom, legTo, { days });
              stats = c.trains.find((t) => String(t.num) === String(v.numeroTreno))?.stats ?? null;
            }
            return {
              num: String(v.numeroTreno ?? ''),
              cat: v.categoriaDescrizione || v.categoria || '',
              from: v.origine,
              to: v.destinazione,
              fromCode: legFrom,
              toCode: legTo,
              dep: v.orarioPartenza,
              arr: v.orarioArrivo,
              stats,
              risk: riskOf(stats),
            };
          }),
        }));
      }
    } catch {
      solutions = null;
    }

    return { from: stationOut(from), to: stationOut(to), date: d, time, days, summary: corr.summary, byHour: corr.byHour, trains, solutions };
  });

  // ---------- replay ----------
  app.get('/replay', async (req): Promise<ReplayFrame> => {
    const { t } = parse(z.object({ t: z.coerce.number({ message: 'required, in epoch ms' }).finite() }), req.query);
    return replay.at(t);
  });
};
