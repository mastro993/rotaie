import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vtDateString, midnight, dateKey, hmToMs, hm } from '../src/time.js';
import { applyVT, newRun, vtRunId } from '../src/runs.js';
import { PositionEngine, delayAt } from '../src/positions.js';
import { Stations } from '../src/stations.js';
import { Store } from '../src/db.js';
import { RailGeometry } from '../src/railgraph.js';
import { summarize, riskOf } from '../src/analytics.js';
import { categoryOf } from '../src/operators.js';
import { Limiter } from '../src/limiter.js';
import { ItaloCollector } from '../src/collectors/italo.js';
import { LiveRegistry } from '../src/live.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rotaie-test-'));

test('ViaggiaTreno date string has the expected shape', () => {
  const s = vtDateString(Date.UTC(2026, 11, 15, 8, 22, 17));
  assert.equal(s, 'Tue Dec 15 2026 09:22:17 GMT+0100');
  const summer = vtDateString(Date.UTC(2026, 6, 1, 6, 0, 0));
  assert.match(summer, /GMT\+0200$/);
});

test('midnight and HH:MM conversions in Europe/Rome', () => {
  assert.equal(midnight('2026-12-15'), 1797289200000); // same as ViaggiaTreno's dataPartenzaTreno
  assert.equal(dateKey(1797289200000), '2026-12-15');
  assert.equal(hm(hmToMs('2026-12-15', '09:22')), '09:22');
  assert.equal(hm(hmToMs('2026-03-29', '04:10')), '04:10'); // DST change day
});

test('categories from ViaggiaTreno fields', () => {
  assert.equal(categoryOf({ compNumeroTreno: ' FR 9515', categoria: '' }), 'FR');
  assert.equal(categoryOf({ compNumeroTreno: 'REG 18508', categoria: 'REG' }), 'REG');
  assert.equal(categoryOf({ categoria: 'IC', compNumeroTreno: '' }), 'IC');
});

function fixtureStations() {
  const store = new Store(tmp());
  const st = new Stations(store);
  const list = [
    ['S01700', 'MILANO CENTRALE', 45.4864, 9.2046], ['S01820', 'MILANO ROGOREDO', 45.4339, 9.2386],
    ['S05043', 'BOLOGNA CENTRALE', 44.5059, 11.3428], ['S05101', 'MODENA', 44.6539, 10.929], ['S06421', 'FIRENZE SANTA MARIA NOVELLA', 43.7764, 11.248],
  ].map(([code, name, lat, lon]) => ({ code, name, short: name, lat, lon, src: 'vt' }));
  store.saveStations(list);
  st.load();
  return { store, st };
}

// Shape copied from a real andamentoTreno response (FR 9515, 15 Dec 2026), trimmed to 4 stops.
const T0 = 1797314940000; // 07:09
const raw = {
  numeroTreno: 9515, categoria: '', compNumeroTreno: ' FR 9515', codiceCliente: 1, tipoTreno: 'PG', provvedimento: 0,
  origine: 'MILANO CENTRALE', destinazione: 'FIRENZE SANTA MARIA NOVELLA', idOrigine: 'S01700', idDestinazione: 'S06421',
  orarioPartenza: T0, orarioArrivo: T0 + 115 * 60000, ritardo: 12, nonPartito: false, arrivato: false, circolante: true,
  stazioneUltimoRilevamento: 'MODENA', oraUltimoRilevamento: T0 + 70 * 60000, subTitle: '', compDurata: '1:55',
  compOrientamento: ['Executive in testa', 'Executive in the head'],
  fermate: [
    { id: 'S01700', stazione: 'MILANO CENTRALE', tipoFermata: 'P', actualFermataType: 1, arrivo_teorico: null, partenza_teorica: T0, arrivoReale: null, partenzaReale: T0 + 5 * 60000, ritardoArrivo: 0, ritardoPartenza: 5, binarioProgrammatoPartenzaDescrizione: '14', binarioEffettivoPartenzaDescrizione: '14' },
    { id: 'S01820', stazione: 'MILANO ROGOREDO', tipoFermata: 'F', actualFermataType: 1, arrivo_teorico: T0 + 8 * 60000, partenza_teorica: T0 + 10 * 60000, arrivoReale: T0 + 15 * 60000, partenzaReale: T0 + 22 * 60000, ritardoArrivo: 7, ritardoPartenza: 12, binarioProgrammatoArrivoDescrizione: '8', binarioEffettivoArrivoDescrizione: '8' },
    { id: 'S05043', stazione: 'BOLOGNA CENTRALE', tipoFermata: 'F', actualFermataType: 0, arrivo_teorico: T0 + 75 * 60000, partenza_teorica: T0 + 78 * 60000, arrivoReale: null, partenzaReale: null },
    { id: 'S06421', stazione: 'FIRENZE SANTA MARIA NOVELLA', tipoFermata: 'A', actualFermataType: 0, arrivo_teorico: T0 + 115 * 60000, partenza_teorica: null, arrivoReale: null, partenzaReale: null },
  ],
};

test('applyVT builds a run with estimates from the live delay', () => {
  const { st } = fixtureStations();
  const run = newRun({ id: vtRunId('S01700', 9515, 1797289200000), num: 9515, date: '2026-12-15', dayMs: 1797289200000, originCode: 'S01700' });
  assert.equal(run.id, 'VT:S01700:9515:2026-12-15');
  const changed = applyVT(run, raw, st, T0 + 72 * 60000);
  assert.ok(changed);
  assert.equal(run.cat, 'FR');
  assert.equal(run.status, 'running');
  assert.equal(run.delay, 12);
  assert.equal(run.stops.length, 4);
  assert.equal(run.stops[1].delayDep, 12);
  assert.equal(run.stops[2].estArr, T0 + 87 * 60000); // 75 + 12
  assert.equal(run.stops[3].estArr, T0 + 127 * 60000);
  assert.equal(run.lastDet.code, 'S05101');
  assert.equal(run.orientation, 'Executive in the head');
});

test('positions: waiting, moving (with detection refinement), dwelling, arrived', () => {
  const { st } = fixtureStations();
  const run = newRun({ id: 'x', num: 9515, date: '2026-12-15', dayMs: 1797289200000, originCode: 'S01700' });
  applyVT(run, raw, st, T0 + 72 * 60000);
  const eng = new PositionEngine({ stations: st });
  assert.equal(eng.at(run, T0 - 60000).state, 'waiting');
  const mid = eng.at(run, T0 + 72 * 60000);
  assert.equal(mid.state, 'moving');
  assert.equal(mid.from, 1); assert.equal(mid.to, 2);
  // Detected at Modena 2 minutes earlier: the train must be at least as far as Modena's projection.
  assert.ok(mid.p[0] > 10.85, `lon ${mid.p[0]} should be past Modena`);
  const dwell = eng.at(run, T0 + 88 * 60000);
  assert.equal(dwell.state, 'at');
  assert.equal(eng.at(run, T0 + 200 * 60000).state, 'arrived');
  assert.equal(delayAt(run, T0 + 30 * 60000), 12);
});

test('rail graph routes along the tracks, not in a straight line', () => {
  const dir = tmp();
  const store = new Store(dir);
  const rg = new RailGeometry({ store, dataDir: dir });
  // An L-shaped double track: A (0,0) → corner (0.2, 0) → B (0.2, 0.2), plus a crossover in the middle.
  const lon = [], lat = [], edges = [];
  const add = (x, y) => { lon.push(x); lat.push(y); return lon.length - 1; };
  const track = (dy) => {
    const ids = [];
    for (let i = 0; i <= 20; i++) ids.push(add(i * 0.01, dy));
    for (let i = 1; i <= 20; i++) ids.push(add(0.2 + dy, i * 0.01));
    for (let i = 1; i < ids.length; i++) edges.push([ids[i - 1], ids[i], 0]);
    return ids;
  };
  const t1 = track(0), t2 = track(0.0004);
  edges.push([t1[10], t2[10], 1]);
  const N = lon.length;
  const deg = new Uint32Array(N + 1);
  for (const [a, b] of edges) { deg[a]++; deg[b]++; }
  const off = new Uint32Array(N + 1); for (let i = 0; i < N; i++) off[i + 1] = off[i] + deg[i];
  const fill = off.slice(0, N); const adj = new Uint32Array(off[N]); const flag = new Uint8Array(off[N]);
  for (const [a, b, f] of edges) { adj[fill[a]] = b; flag[fill[a]++] = f; adj[fill[b]] = a; flag[fill[b]++] = f; }
  rg.save({ lon: Float32Array.from(lon), lat: Float32Array.from(lat), off, adj, flag });
  assert.ok(rg.load());
  const line = rg.route([0, 0.0002], [0.2002, 0.2]);
  assert.ok(line, 'a route is found');
  assert.ok(line.some(([x, y]) => x > 0.19 && y < 0.01), 'goes through the corner');
});

test('summaries and risk', () => {
  const s = summarize([0, 2, 4, 6, 20, 35], 1, 7, { onTimeMin: 5, lateMin: 15 });
  assert.equal(s.onTime, 50);
  assert.equal(s.within15, 66.7);
  assert.equal(s.median, 4);
  assert.equal(riskOf(s).level, 'high');
  assert.equal(riskOf(summarize([0, 1, 2, 3], 0, 4, { onTimeMin: 5, lateMin: 15 })).level, 'low');
});

test('limiter respects the rate', async () => {
  const lim = new Limiter({ rps: 20, concurrency: 5 });
  const t0 = Date.now();
  await Promise.all(Array.from({ length: 30 }, () => lim.schedule(() => 1)));
  const dt = Date.now() - t0;
  assert.ok(dt >= 450, `30 jobs at 20/s took ${dt} ms`);
});

test('Italo collector stitches station boards into one train', () => {
  const { store, st } = fixtureStations();
  st.addItalo([{ code: 'MC_', name: 'Milano Centrale', lat: 45.4866, lon: 9.2049 }, { code: 'BC_', name: 'Bologna Centrale', lat: 44.506, lon: 11.343 }]);
  const live = new LiveRegistry({ store });
  const col = new ItaloCollector({ italo: null, live, stations: st, store, config: { italoIntervalS: 150 } });
  const now = hmToMs(dateKey(Date.now()), '09:30');
  const mc = st.get('IT:MC_'), bc = st.get('IT:BC_');
  assert.equal(mc.aliasOf, 'S01700');
  col._merge(mc, { arrivals: [], departures: [{ number: '9975', other: 'NAPOLI CENTRALE', sched: '09:35', est: '09:40', delay: 5, platform: '12', info: null }] }, now);
  col._merge(bc, { departures: [], arrivals: [{ number: '9975', other: 'TORINO PORTA NUOVA', sched: '10:40', est: '10:45', delay: 5, platform: null, info: null }] }, now);
  const run = [...live.runs.values()].find(r => r.num === '9975');
  assert.ok(run);
  assert.deepEqual(run.stops.map(s => s.code), ['S01700', 'S05043']);
  assert.equal(run.delay, 5);
  assert.equal(run.status, 'planned');
  // Ten minutes later the train is gone from Milano's board: it has left.
  col._merge(mc, { arrivals: [], departures: [] }, now + 11 * 60000);
  assert.ok(run.stops[0].actDep);
  assert.equal(run.status, 'running');
});
