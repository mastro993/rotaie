import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { categoryOf, dateKey, hm, hmToMs, midnight, vtDateString } from '@rotaie/shared';
import { describe, expect, test } from 'vitest';
import { riskOf, summarize } from '../src/analytics';
import { ItaloCollector } from '../src/collectors/italo';
import { Store } from '../src/db';
import { Limiter } from '../src/limiter';
import { LiveRegistry } from '../src/live';
import { delayAt, PositionEngine } from '../src/positions';
import { RailGeometry } from '../src/railgraph';
import { applyVT, newRun, vtRunId } from '../src/runs';
import { Stations } from '../src/stations';
import type { VTTrain } from '../src/upstream/viaggiatreno';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rotaie-test-'));

describe('time', () => {
  test('ViaggiaTreno date string has the expected shape', () => {
    expect(vtDateString(Date.UTC(2026, 11, 15, 8, 22, 17))).toBe('Tue Dec 15 2026 09:22:17 GMT+0100');
    expect(vtDateString(Date.UTC(2026, 6, 1, 6, 0, 0))).toMatch(/GMT\+0200$/);
  });

  test('midnight and HH:MM conversions in Europe/Rome', () => {
    expect(midnight('2026-12-15')).toBe(1797289200000); // same as ViaggiaTreno's dataPartenzaTreno
    expect(dateKey(1797289200000)).toBe('2026-12-15');
    expect(hm(hmToMs('2026-12-15', '09:22'))).toBe('09:22');
    expect(hm(hmToMs('2026-03-29', '04:10'))).toBe('04:10'); // DST change day
  });
});

test('categories from ViaggiaTreno fields', () => {
  expect(categoryOf({ compNumeroTreno: ' FR 9515', categoria: '' })).toBe('FR');
  expect(categoryOf({ compNumeroTreno: 'REG 18508', categoria: 'REG' })).toBe('REG');
  expect(categoryOf({ categoria: 'IC', compNumeroTreno: '' })).toBe('IC');
});

function fixtureStations() {
  const store = new Store(tmp());
  const st = new Stations(store);
  const list = (
    [
      ['S01700', 'MILANO CENTRALE', 45.4864, 9.2046],
      ['S01820', 'MILANO ROGOREDO', 45.4339, 9.2386],
      ['S05043', 'BOLOGNA CENTRALE', 44.5059, 11.3428],
      ['S05101', 'MODENA', 44.6539, 10.929],
      ['S06421', 'FIRENZE SANTA MARIA NOVELLA', 43.7764, 11.248],
    ] as const
  ).map(([code, name, lat, lon]) => ({ code, name, short: name, lat, lon, src: 'vt' as const }));
  store.saveStations(list);
  st.load();
  return { store, st };
}

// Shape copied from a real andamentoTreno response (FR 9515, 15 Dec 2026), trimmed to 4 stops.
const T0 = 1797314940000; // 07:09
const raw: VTTrain = {
  numeroTreno: 9515,
  categoria: '',
  compNumeroTreno: ' FR 9515',
  codiceCliente: 1,
  tipoTreno: 'PG',
  provvedimento: 0,
  origine: 'MILANO CENTRALE',
  destinazione: 'FIRENZE SANTA MARIA NOVELLA',
  idOrigine: 'S01700',
  idDestinazione: 'S06421',
  orarioPartenza: T0,
  orarioArrivo: T0 + 115 * 60000,
  ritardo: 12,
  nonPartito: false,
  arrivato: false,
  circolante: true,
  stazioneUltimoRilevamento: 'MODENA',
  oraUltimoRilevamento: T0 + 70 * 60000,
  subTitle: '',
  compDurata: '1:55',
  compOrientamento: ['Executive in testa', 'Executive in the head'],
  fermate: [
    {
      id: 'S01700',
      stazione: 'MILANO CENTRALE',
      tipoFermata: 'P',
      actualFermataType: 1,
      arrivo_teorico: null,
      partenza_teorica: T0,
      arrivoReale: null,
      partenzaReale: T0 + 5 * 60000,
      ritardoArrivo: 0,
      ritardoPartenza: 5,
      binarioProgrammatoPartenzaDescrizione: '14',
      binarioEffettivoPartenzaDescrizione: '14',
    },
    {
      id: 'S01820',
      stazione: 'MILANO ROGOREDO',
      tipoFermata: 'F',
      actualFermataType: 1,
      arrivo_teorico: T0 + 8 * 60000,
      partenza_teorica: T0 + 10 * 60000,
      arrivoReale: T0 + 15 * 60000,
      partenzaReale: T0 + 22 * 60000,
      ritardoArrivo: 7,
      ritardoPartenza: 12,
      binarioProgrammatoArrivoDescrizione: '8',
      binarioEffettivoArrivoDescrizione: '8',
    },
    {
      id: 'S05043',
      stazione: 'BOLOGNA CENTRALE',
      tipoFermata: 'F',
      actualFermataType: 0,
      arrivo_teorico: T0 + 75 * 60000,
      partenza_teorica: T0 + 78 * 60000,
      arrivoReale: null,
      partenzaReale: null,
    },
    {
      id: 'S06421',
      stazione: 'FIRENZE SANTA MARIA NOVELLA',
      tipoFermata: 'A',
      actualFermataType: 0,
      arrivo_teorico: T0 + 115 * 60000,
      partenza_teorica: null,
      arrivoReale: null,
      partenzaReale: null,
    },
  ],
};

test('applyVT builds a run with estimates from the live delay', () => {
  const { st } = fixtureStations();
  const run = newRun({ id: vtRunId('S01700', 9515, 1797289200000), num: 9515, date: '2026-12-15', dayMs: 1797289200000, originCode: 'S01700' });
  expect(run.id).toBe('VT:S01700:9515:2026-12-15');
  expect(applyVT(run, raw, st, T0 + 72 * 60000)).toBe(true);
  expect(run.cat).toBe('FR');
  expect(run.status).toBe('running');
  expect(run.delay).toBe(12);
  expect(run.stops).toHaveLength(4);
  expect(run.stops[1]?.delayDep).toBe(12);
  expect(run.stops[2]?.estArr).toBe(T0 + 87 * 60000); // 75 + 12
  expect(run.stops[3]?.estArr).toBe(T0 + 127 * 60000);
  expect(run.lastDet?.code).toBe('S05101');
  expect(run.orientation).toBe('Executive in the head');
});

test('positions: waiting, moving (with detection refinement), dwelling, arrived', () => {
  const { st } = fixtureStations();
  const run = newRun({ id: 'x', num: 9515, date: '2026-12-15', dayMs: 1797289200000, originCode: 'S01700' });
  applyVT(run, raw, st, T0 + 72 * 60000);
  const eng = new PositionEngine({ stations: st });
  expect(eng.at(run, T0 - 60000)?.state).toBe('waiting');
  const mid = eng.at(run, T0 + 72 * 60000);
  expect(mid?.state).toBe('moving');
  expect(mid?.from).toBe(1);
  expect(mid?.to).toBe(2);
  // Detected at Modena 2 minutes earlier: the train must be at least as far as Modena's projection.
  expect(mid?.p[0]).toBeGreaterThan(10.85);
  expect(eng.at(run, T0 + 88 * 60000)?.state).toBe('at');
  expect(eng.at(run, T0 + 200 * 60000)?.state).toBe('arrived');
  expect(delayAt(run, T0 + 30 * 60000)).toBe(12);
});

test('rail graph routes along the tracks, not in a straight line', () => {
  const dir = tmp();
  const store = new Store(dir);
  const rg = new RailGeometry({ store, dataDir: dir });
  // An L-shaped double track: A (0,0) → corner (0.2, 0) → B (0.2, 0.2), plus a crossover in the middle.
  const lon: number[] = [];
  const lat: number[] = [];
  const edges: [number, number, number][] = [];
  const add = (x: number, y: number) => {
    lon.push(x);
    lat.push(y);
    return lon.length - 1;
  };
  const track = (dy: number) => {
    const ids: number[] = [];
    for (let i = 0; i <= 20; i++) ids.push(add(i * 0.01, dy));
    for (let i = 1; i <= 20; i++) ids.push(add(0.2 + dy, i * 0.01));
    for (let i = 1; i < ids.length; i++) edges.push([ids[i - 1]!, ids[i]!, 0]);
    return ids;
  };
  const t1 = track(0);
  const t2 = track(0.0004);
  edges.push([t1[10]!, t2[10]!, 1]);
  rg.save(RailGeometry.csr(lon, lat, edges));
  expect(rg.load()).toBe(true);
  const line = rg.route([0, 0.0002], [0.2002, 0.2]);
  expect(line, 'a route is found').toBeTruthy();
  expect(
    line?.some(([x, y]) => x > 0.19 && y < 0.01),
    'goes through the corner',
  ).toBe(true);
});

test('summaries and risk', () => {
  const s = summarize([0, 2, 4, 6, 20, 35], 1, 7, { onTimeMin: 5, lateMin: 15 });
  expect(s.onTime).toBe(50);
  expect(s.within15).toBe(66.7);
  expect(s.median).toBe(4);
  expect(riskOf(s).level).toBe('high');
  expect(riskOf(summarize([0, 1, 2, 3], 0, 4, { onTimeMin: 5, lateMin: 15 })).level).toBe('low');
});

test('limiter respects the rate', async () => {
  const lim = new Limiter({ rps: 20, concurrency: 5 });
  const t0 = Date.now();
  await Promise.all(Array.from({ length: 30 }, () => lim.schedule(() => 1)));
  const dt = Date.now() - t0;
  expect(dt, `30 jobs at 20/s took ${dt} ms`).toBeGreaterThanOrEqual(450);
});

test('Italo collector stitches station boards into one train', () => {
  const { store, st } = fixtureStations();
  st.addItalo([
    { code: 'MC_', name: 'Milano Centrale', lat: 45.4866, lon: 9.2049 },
    { code: 'BC_', name: 'Bologna Centrale', lat: 44.506, lon: 11.343 },
  ]);
  const live = new LiveRegistry(store);
  const col = new ItaloCollector(null, live, st, store, { italoIntervalS: 150 });
  const now = hmToMs(dateKey(Date.now()), '09:30') as number;
  const mc = st.get('IT:MC_')!;
  const bc = st.get('IT:BC_')!;
  expect(mc.aliasOf).toBe('S01700');
  col.merge(
    mc,
    { arrivals: [], departures: [{ number: '9975', other: 'NAPOLI CENTRALE', sched: '09:35', est: '09:40', delay: 5, platform: '12', info: null }] },
    now,
  );
  col.merge(
    bc,
    { departures: [], arrivals: [{ number: '9975', other: 'TORINO PORTA NUOVA', sched: '10:40', est: '10:45', delay: 5, platform: null, info: null }] },
    now,
  );
  const run = [...live.runs.values()].find((r) => r.num === '9975');
  expect(run).toBeTruthy();
  expect(run?.stops.map((s) => s.code)).toEqual(['S01700', 'S05043']);
  expect(run?.delay).toBe(5);
  expect(run?.status).toBe('planned');
  // Ten minutes later the train is gone from Milano's board: it has left.
  col.merge(mc, { arrivals: [], departures: [] }, now + 11 * 60000);
  expect(run?.stops[0]?.actDep).toBeTruthy();
  expect(run?.status).toBe('running');
});
