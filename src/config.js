// Runtime configuration. Every value can be overridden with an environment variable.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const num = (name, def) => {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};
const bool = (name, def) => {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  return /^(1|true|yes|on)$/i.test(v);
};
const str = (name, def) => process.env[name] || def;

export const config = {
  root,
  port: num('PORT', 8736),
  host: str('HOST', '0.0.0.0'),
  dataDir: path.resolve(str('DATA_DIR', path.join(root, 'data'))),

  // Upstream sources
  vtBase: str('VT_BASE', 'http://www.viaggiatreno.it/infomobilita/resteasy/viaggiatreno'),
  italoBase: str('ITALO_BASE', 'https://italoinviaggio.italotreno.com'),
  enableItalo: bool('ENABLE_ITALO', true),
  userAgent: str('USER_AGENT', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'),

  // Politeness: global ceiling on requests per second to ViaggiaTreno, and parallelism.
  vtMaxRps: num('VT_MAX_RPS', 6),
  vtConcurrency: num('VT_CONCURRENCY', 4),
  // How often a running train is refreshed (seconds). Lower = fresher, more requests.
  trackIntervalS: num('TRACK_INTERVAL_S', 120),
  // Share of the request budget used to sweep station boards to discover trains.
  discoveryShare: num('DISCOVERY_SHARE', 0.25),
  italoIntervalS: num('ITALO_INTERVAL_S', 150),

  // Position push to browsers (seconds)
  pushIntervalS: num('PUSH_INTERVAL_S', 4),

  // History retention (days)
  retentionDays: num('RETENTION_DAYS', 120),

  // Real track geometry from OpenStreetMap (Overpass). auto = build in background on first start.
  railGeometry: str('RAIL_GEOMETRY', 'auto'), // auto | off
  overpassUrls: str('OVERPASS_URLS', 'https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter').split(',').map(s => s.trim()).filter(Boolean),

  // On-time thresholds (minutes) used in statistics.
  onTimeMin: num('ON_TIME_MIN', 5),
  lateMin: num('LATE_MIN', 15),

  logLevel: str('LOG_LEVEL', 'info'),
  // Sanity floor for the station download (the real registry has ~3,300 stations).
  minStations: num('MIN_STATIONS', 500),
};
