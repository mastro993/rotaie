// Synthetic Italian rail network used by the mock upstream server and the history seeder.
// Station coordinates are real (approximate); timetables and delays are invented.
import { dateKey, midnight } from '@rotaie/shared';

/** [code, name, short name, lat, lon, Italo code?] */
export type MockStation = [string, string, string, number, number, string?];

export const STATIONS: MockStation[] = [
  ['S00219', 'TORINO PORTA NUOVA', 'Torino P.N.', 45.0621, 7.6785, 'TOP'],
  ['S00452', 'NOVARA', 'Novara', 45.4518, 8.6248],
  ['S01700', 'MILANO CENTRALE', 'Milano C.le', 45.4864, 9.2046, 'MC_'],
  ['S01820', 'MILANO ROGOREDO', 'Milano Rogoredo', 45.4339, 9.2386, 'RG_'],
  ['S01322', 'MONZA', 'Monza', 45.5776, 9.2729],
  ['S01529', 'BERGAMO', 'Bergamo', 45.6908, 9.6748],
  ['S01717', 'BRESCIA', 'Brescia', 45.5321, 10.2128, 'BSC'],
  ['S02430', 'VERONA PORTA NUOVA', 'Verona P.N.', 45.429, 10.982],
  ['S02503', 'VICENZA', 'Vicenza', 45.5405, 11.5402],
  ['S02581', 'PADOVA', 'Padova', 45.4178, 11.881, 'PD_'],
  ['S02589', 'VENEZIA MESTRE', 'Venezia Mestre', 45.4825, 12.2318],
  ['S02593', 'VENEZIA SANTA LUCIA', 'Venezia S.L.', 45.441, 12.3208],
  ['S01645', 'LODI', 'Lodi', 45.3093, 9.4958],
  ['S05029', 'PIACENZA', 'Piacenza', 45.0517, 9.6994],
  ['S05009', 'PARMA', 'Parma', 44.8095, 10.329],
  ['S05038', 'REGGIO EMILIA', 'Reggio Emilia', 44.6987, 10.6377],
  ['S05101', 'MODENA', 'Modena', 44.6539, 10.929],
  ['S05043', 'BOLOGNA CENTRALE', 'Bologna C.le', 44.5059, 11.3428, 'BC_'],
  ['S05132', 'IMOLA', 'Imola', 44.3545, 11.7148],
  ['S05072', 'FAENZA', 'Faenza', 44.2918, 11.8805],
  ['S05101X', 'FORLI', 'Forli', 44.2198, 12.0548],
  ['S05150', 'RIMINI', 'Rimini', 44.0636, 12.5729],
  ['S07104', 'ANCONA', 'Ancona', 43.6075, 13.4977],
  ['S07604', 'PESCARA CENTRALE', 'Pescara C.le', 42.459, 14.2072],
  ['S11006', 'FOGGIA', 'Foggia', 41.4655, 15.564],
  ['S11119', 'BARI CENTRALE', 'Bari C.le', 41.1175, 16.8697],
  ['S06421', 'FIRENZE SANTA MARIA NOVELLA', 'Firenze S.M.N.', 43.7764, 11.248, 'SMN'],
  ['S06420', 'FIRENZE RIFREDI', 'Firenze Rifredi', 43.797, 11.235],
  ['S06409', 'PRATO CENTRALE', 'Prato C.le', 43.8766, 11.1076],
  ['S06402', 'PISTOIA', 'Pistoia', 43.9284, 10.9213],
  ['S06225', 'LUCCA', 'Lucca', 43.8375, 10.5066],
  ['S06205', 'VIAREGGIO', 'Viareggio', 43.8724, 10.2525],
  ['S06501', 'PISA CENTRALE', 'Pisa C.le', 43.7083, 10.3986],
  ['S06900', 'FIRENZE CAMPO MARTE', 'Firenze C.M.', 43.7765, 11.2779],
  ['S06814', 'AREZZO', 'Arezzo', 43.4646, 11.873],
  ['S04203', 'GENOVA PIAZZA PRINCIPE', 'Genova P.P.', 44.4175, 8.9218, 'G__'],
  ['S04700', 'GENOVA BRIGNOLE', 'Genova Brignole', 44.4064, 8.9467, 'GB_'],
  ['S04800', 'LA SPEZIA CENTRALE', 'La Spezia C.le', 44.111, 9.816],
  ['S08409', 'ROMA TERMINI', 'Roma Termini', 41.901, 12.5016, 'RMT'],
  ['S08217', 'ROMA TIBURTINA', 'Roma Tiburtina', 41.9104, 12.531, 'RTB'],
  ['S08501', 'LATINA', 'Latina', 41.5185, 12.937],
  ['S08608', 'FORMIA', 'Formia', 41.256, 13.606],
  ['S09218', 'NAPOLI CENTRALE', 'Napoli C.le', 40.853, 14.2724, 'NAC'],
  ['S09818', 'SALERNO', 'Salerno', 40.6748, 14.7722, 'SAL'],
];
export const byCode = new Map(STATIONS.map((s) => [s[0], s]));

type Leg = [string, number];
/** [category, operator, stops [code, minutes from previous], first HH, last HH, every min, base number, dwell] */
type Line = [string, number, Leg[], number, number, number, number, number];

export const LINES: Line[] = [
  [
    'FR',
    1,
    [
      ['S00219', 0],
      ['S01700', 58],
      ['S01820', 9],
      ['S05043', 56],
      ['S06421', 37],
      ['S08409', 92],
      ['S09218', 70],
      ['S09818', 38],
    ],
    6,
    20,
    60,
    9500,
    4,
  ],
  [
    'FR',
    1,
    [
      ['S01700', 0],
      ['S01717', 36],
      ['S02430', 38],
      ['S02503', 26],
      ['S02581', 17],
      ['S02589', 15],
      ['S02593', 10],
    ],
    6,
    21,
    60,
    9700,
    3,
  ],
  [
    'FR',
    1,
    [
      ['S01700', 0],
      ['S05043', 62],
      ['S05150', 55],
      ['S07104', 62],
      ['S07604', 80],
      ['S11006', 95],
      ['S11119', 70],
    ],
    7,
    18,
    120,
    9800,
    4,
  ],
  [
    'IC',
    4,
    [
      ['S01700', 0],
      ['S04203', 95],
      ['S04700', 8],
      ['S04800', 75],
      ['S06501', 62],
      ['S08409', 200],
    ],
    6,
    18,
    120,
    500,
    3,
  ],
  [
    'IC',
    4,
    [
      ['S08409', 0],
      ['S08501', 45],
      ['S08608', 40],
      ['S09218', 65],
    ],
    6,
    20,
    120,
    700,
    2,
  ],
  [
    'REG',
    2,
    [
      ['S06421', 0],
      ['S06420', 6],
      ['S06409', 14],
      ['S06402', 15],
      ['S06225', 30],
      ['S06205', 22],
    ],
    5,
    22,
    30,
    18500,
    1,
  ],
  [
    'RV',
    2,
    [
      ['S06421', 0],
      ['S06420', 6],
      ['S06501', 55],
    ],
    6,
    22,
    30,
    3100,
    1,
  ],
  [
    'REG',
    2,
    [
      ['S06900', 0],
      ['S06421', 7],
      ['S06814', 60],
    ],
    5,
    22,
    60,
    11800,
    1,
  ],
  [
    'REG',
    63,
    [
      ['S01700', 0],
      ['S01322', 12],
      ['S01529', 40],
    ],
    5,
    23,
    30,
    2600,
    1,
  ],
  [
    'REG',
    63,
    [
      ['S01820', 0],
      ['S01645', 22],
      ['S05029', 25],
    ],
    5,
    22,
    60,
    2200,
    1,
  ],
  [
    'REG',
    18,
    [
      ['S05043', 0],
      ['S05132', 25],
      ['S05072', 14],
      ['S05101X', 12],
      ['S05150', 35],
    ],
    5,
    22,
    60,
    17500,
    1,
  ],
  [
    'REG',
    18,
    [
      ['S05043', 0],
      ['S05101', 22],
      ['S05038', 18],
      ['S05009', 18],
      ['S05029', 35],
    ],
    5,
    22,
    60,
    17000,
    1,
  ],
];
/** Italo (from its own boards): stations by Italo code. [stops, first HH, last HH, every min, base number, dwell] */
export const ITALO_LINE: [Leg[], number, number, number, number, number] = [
  [
    ['TOP', 0],
    ['MC_', 60],
    ['RG_', 9],
    ['BC_', 58],
    ['SMN', 37],
    ['RTB', 88],
    ['RMT', 8],
    ['NAC', 70],
    ['SAL', 38],
  ],
  6,
  20,
  120,
  9900,
  4,
];

export interface MockStop {
  code: string;
  arr: number | null;
  dep: number | null;
  delay: number;
  cancelled: boolean;
}

export interface MockRun {
  num: string;
  cat: string;
  op: number;
  src: 'vt' | 'italo';
  stops: MockStop[];
  cancelled: boolean;
  partial: boolean;
  day: number;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** All runs of a service day, with schedule, delays and cancellations. */
export function dayRuns(key: string): MockRun[] {
  const base = midnight(key);
  const daySeed = Number(key.replace(/-/g, ''));
  const out: MockRun[] = [];
  const build = (cat: string, op: number, stops: Leg[], startMin: number, num: number, dwell: number, src: 'vt' | 'italo') => {
    const r = rng(num * 7919 + daySeed);
    const badDay = rng(daySeed)() < 0.2;
    let t = base + startMin * 60000;
    let delay = Math.floor(r() * 3);
    const cancelled = r() < 0.02;
    const partialFrom = !cancelled && r() < 0.02 ? Math.max(1, stops.length - 2) : null;
    const st = stops.map(([code, mins], i): MockStop => {
      t += mins * 60000;
      const arr = i === 0 ? null : t;
      const dep = i === stops.length - 1 ? null : t + (i === 0 ? 0 : dwell * 60000);
      if (i > 0) {
        if (r() < (badDay ? 0.45 : 0.28)) delay += 1 + Math.floor(r() * 7);
        if (r() < (badDay ? 0.08 : 0.025)) delay += 10 + Math.floor(r() * 35);
        if (delay > 2 && r() < 0.3) delay -= 1 + Math.floor(r() * 2);
      }
      if (i > 0) t = dep ?? t;
      return { code, arr, dep, delay, cancelled: partialFrom != null && i >= partialFrom };
    });
    out.push({ num: String(num), cat, op, src, stops: st, cancelled, partial: partialFrom != null, day: base });
  };
  const reverse = (stops: Leg[]): Leg[] => [...stops].reverse().map(([c], i): Leg => [c, i === 0 ? 0 : (stops[stops.length - i] as Leg)[1]]);
  for (const [cat, op, stops, h1, h2, every, baseNum, dwell] of LINES) {
    let k = 0;
    for (let m = h1 * 60; m <= h2 * 60; m += every, k++) {
      build(cat, op, stops, m + (k % 3), baseNum + k * 2, dwell, 'vt');
      build(cat, op, reverse(stops), m + 17, baseNum + k * 2 + 1, dwell, 'vt');
    }
  }
  const [stops, h1, h2, every, baseNum, dwell] = ITALO_LINE;
  let k = 0;
  for (let m = h1 * 60; m <= h2 * 60; m += every, k++) {
    build('ITA', 910, stops, m + 5, baseNum + k * 2, dwell, 'italo');
    build('ITA', 910, reverse(stops), m + 35, baseNum + k * 2 + 1, dwell, 'italo');
  }
  return out;
}

export function todayKey(): string {
  return dateKey(Date.now());
}
