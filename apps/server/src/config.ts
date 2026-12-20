// Runtime configuration. Every value can be overridden with an environment variable,
// and every value is validated at start-up so a typo fails loudly instead of silently.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// apps/server/src (dev) and apps/server/dist (build) are both three levels below the repo root.
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', '..');

const num = (def: number) => z.preprocess((v) => (v === undefined || v === '' ? undefined : Number(v)), z.number().finite().default(def));
const bool = (def: boolean) => z.preprocess((v) => (v === undefined || v === '' ? undefined : /^(1|true|yes|on)$/i.test(String(v))), z.boolean().default(def));
const str = (def: string) => z.preprocess((v) => (v === '' ? undefined : v), z.string().default(def));
const list = (def: string) =>
  str(def).transform((s) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  );

const Env = z.object({
  PORT: num(8736),
  HOST: str('0.0.0.0'),
  DATA_DIR: str(path.join(root, 'data')),
  WEB_DIR: str(path.join(root, 'apps', 'web', 'dist')),

  // Upstream sources
  VT_BASE: str('http://www.viaggiatreno.it/infomobilita/resteasy/viaggiatreno'),
  ITALO_BASE: str('https://italoinviaggio.italotreno.com'),
  ENABLE_ITALO: bool(true),
  USER_AGENT: str('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'),

  // Politeness: global ceiling on requests per second to ViaggiaTreno, and parallelism.
  VT_MAX_RPS: num(6),
  VT_CONCURRENCY: num(4),
  // How often a running train is refreshed (seconds). Lower = fresher, more requests.
  TRACK_INTERVAL_S: num(120),
  // Share of the request budget used to sweep station boards to discover trains.
  DISCOVERY_SHARE: num(0.25),
  ITALO_INTERVAL_S: num(150),

  // Position push to browsers (seconds)
  PUSH_INTERVAL_S: num(4),
  // History retention (days)
  RETENTION_DAYS: num(120),

  // Real track geometry from OpenStreetMap (Overpass). auto = build in background on first start.
  RAIL_GEOMETRY: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['auto', 'off']).default('auto')),
  OVERPASS_URLS: list(
    'https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ),

  // On-time thresholds (minutes) used in statistics.
  ON_TIME_MIN: num(5),
  LATE_MIN: num(15),

  LOG_LEVEL: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['debug', 'info', 'warn', 'error']).default('info')),
  // Sanity floor for the station download (the real registry has ~3,300 stations).
  MIN_STATIONS: num(500),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  const e = parsed.data;
  return {
    root,
    port: e.PORT,
    host: e.HOST,
    dataDir: path.resolve(root, e.DATA_DIR),
    webDir: path.resolve(root, e.WEB_DIR),
    vtBase: e.VT_BASE,
    italoBase: e.ITALO_BASE,
    enableItalo: e.ENABLE_ITALO,
    userAgent: e.USER_AGENT,
    vtMaxRps: e.VT_MAX_RPS,
    vtConcurrency: e.VT_CONCURRENCY,
    trackIntervalS: e.TRACK_INTERVAL_S,
    discoveryShare: e.DISCOVERY_SHARE,
    italoIntervalS: e.ITALO_INTERVAL_S,
    pushIntervalS: e.PUSH_INTERVAL_S,
    retentionDays: e.RETENTION_DAYS,
    railGeometry: e.RAIL_GEOMETRY,
    overpassUrls: e.OVERPASS_URLS,
    onTimeMin: e.ON_TIME_MIN,
    lateMin: e.LATE_MIN,
    logLevel: e.LOG_LEVEL,
    minStations: e.MIN_STATIONS,
  };
}

export type Config = ReturnType<typeof loadConfig>;

/** Delay thresholds used by the statistics. */
export type Thresholds = Pick<Config, 'onTimeMin' | 'lateMin'>;
