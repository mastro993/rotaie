// Rotaie Live — entry point.
import http from 'node:http';
import path from 'node:path';
import { config } from './config.js';
import { logger } from './log.js';
import { Store } from './db.js';
import { Stations } from './stations.js';
import { Limiter } from './limiter.js';
import { ViaggiaTreno } from './upstream/viaggiatreno.js';
import { Italo } from './upstream/italo.js';
import { LiveRegistry } from './live.js';
import { VTCollector } from './collectors/vt.js';
import { ItaloCollector } from './collectors/italo.js';
import { PositionEngine } from './positions.js';
import { RailGeometry } from './railgraph.js';
import { Analytics } from './analytics.js';
import { Replay } from './replay.js';
import { LiveHub } from './hub.js';
import { Router, SseHub, serveStatic, sendError } from './http.js';
import { registerApi } from './api.js';
import { addDays, today } from './time.js';

const log = logger('server');

async function main() {
  const store = new Store(config.dataDir);
  const stations = new Stations(store);
  log.info(`${stations.load()} stations in the local registry`);

  const vt = new ViaggiaTreno({ base: config.vtBase, userAgent: config.userAgent, limiter: new Limiter({ rps: config.vtMaxRps, concurrency: config.vtConcurrency }) });
  const italo = new Italo({ base: config.italoBase, userAgent: config.userAgent, limiter: new Limiter({ rps: 1, concurrency: 1 }) });
  const live = new LiveRegistry({ store });

  let engine;
  const rail = new RailGeometry({ store, dataDir: config.dataDir, onSegmentReady: (a, b) => engine?.invalidate(a, b) });
  engine = new PositionEngine({ stations, geometry: (a, b, ca, cb) => rail.get(a, b, ca, cb) });
  const analytics = new Analytics({ store, stations, config });
  const replay = new Replay({ store, engine });
  const sse = new SseHub();
  const hub = new LiveHub({ live, engine, sse, pushIntervalS: config.pushIntervalS });

  // Station registry: fetch on first run (blocking), refresh weekly in the background.
  const vtStations = () => [...stations.byCode.values()].filter(s => s.src === 'vt').length;
  if (vtStations() < config.minStations) {
    log.info('downloading the station registry from ViaggiaTreno (first start)…');
    await stations.refreshFromVT(vt, { force: true, minStations: config.minStations }).catch(e => log.error(`station download failed: ${e.message}`));
    if (vtStations() < config.minStations) log.error('station registry is empty: is ViaggiaTreno reachable from this machine? Retrying in the background every 10 minutes.');
  } else {
    stations.refreshFromVT(vt, { minStations: config.minStations }).catch(() => {});
  }
  setInterval(() => {
    const force = vtStations() < config.minStations;
    stations.refreshFromVT(vt, { force, minStations: config.minStations }).catch(() => {});
  }, 10 * 60000);
  const refreshWeights = () => { try { stations.setWeights(analytics.stationWeights()); } catch (e) { log.warn(e.message); } };
  refreshWeights();

  live.restore(stations);
  const vtCollector = new VTCollector({ vt, live, stations, config });
  vtCollector.start();
  let italoCollector = null;
  if (config.enableItalo) {
    italoCollector = new ItaloCollector({ italo, live, stations, store, config });
    italoCollector.start();
  }
  hub.start();

  // Track geometry
  if (config.railGeometry === 'off') { /* straight lines between stops */ }
  else if (rail.load()) engine.clear();
  else if (config.railGeometry === 'auto') {
    setTimeout(async () => {
      try {
        const coords = [...stations.byCode.values()].filter(s => s.lat != null && s.src === 'vt').map(s => [s.lon, s.lat]);
        await rail.build({ stationCoords: coords, overpassUrls: config.overpassUrls });
        store.run('DELETE FROM seggeom');
        if (rail.load()) engine.clear();
      } catch (e) {
        rail.status = { ...rail.status, state: 'failed', error: e.message };
        log.warn(`rail geometry build failed (${e.message}); trains move in straight lines between stops. Retry with: npm run rail:build`);
      }
    }, 90000);
  }

  // Periodic jobs
  setInterval(() => live.flush(), 5000);
  setInterval(refreshWeights, 3600000);
  setTimeout(refreshWeights, 10 * 60000); setTimeout(refreshWeights, 30 * 60000); // early on, history grows fast
  const prune = () => { try { store.prune(addDays(today(), -config.retentionDays)); } catch (e) { log.warn(`prune: ${e.message}`); } };
  setInterval(prune, 6 * 3600000); prune();

  // HTTP
  const router = new Router();
  registerApi(router, { config, store, stations, live, vtCollector, italoCollector, vt, engine, analytics, replay, hub, sse, rail });
  const publicDir = path.join(config.root, 'public');
  const vendorDir = path.join(config.root, 'node_modules', 'maplibre-gl', 'dist');

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    try {
      if (url.pathname.startsWith('/api/')) {
        const m = router.match(req.method, url.pathname);
        if (!m) return sendError(req, res, 404, 'Unknown endpoint');
        return await m.handler(req, res, m.params);
      }
      const font = /^\/vendor\/fonts\/(barlow|barlow-condensed)\/([\w.-]+\.woff2)$/.exec(url.pathname);
      if (url.pathname.startsWith('/vendor/maplibre-gl/')) {
        if (serveStatic(req, res, vendorDir, url.pathname.slice('/vendor/maplibre-gl/'.length), { maxAge: 86400 })) return;
      } else if (font) {
        if (serveStatic(req, res, path.join(config.root, 'node_modules', '@fontsource', font[1], 'files'), font[2], { maxAge: 31536000 })) return;
      } else {
        const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        if (serveStatic(req, res, publicDir, rel)) return;
        if (!path.extname(url.pathname) && serveStatic(req, res, publicDir, 'index.html')) return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
    } catch (e) {
      log.error(`${req.method} ${url.pathname}: ${e.stack || e.message}`);
      if (!res.headersSent) sendError(req, res, 500, 'Internal error');
      else res.end();
    }
  });
  server.listen(config.port, config.host, () => log.info(`Rotaie on http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`));

  const shutdown = () => {
    log.info('shutting down, saving state…');
    try { live.flush(); } catch { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => { console.error(e); process.exit(1); });
