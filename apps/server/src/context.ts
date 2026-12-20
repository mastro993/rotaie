// Wires the long-lived services together. Creating the context starts nothing: the
// collectors and timers start in `startBackground`, so tests can use the API alone.
import { addDays, today } from '@rotaie/shared';
import { Analytics } from './analytics';
import { ItaloCollector } from './collectors/italo';
import { VTCollector } from './collectors/vt';
import type { Config } from './config';
import { Store } from './db';
import type { LonLat } from './geo';
import { LiveHub } from './hub';
import { Limiter } from './limiter';
import { LiveRegistry } from './live';
import { errorMessage, logger } from './log';
import { PositionEngine } from './positions';
import { RailGeometry } from './railgraph';
import { Replay } from './replay';
import { SseHub } from './sse';
import { Stations } from './stations';
import { Italo } from './upstream/italo';
import { ViaggiaTreno } from './upstream/viaggiatreno';

const log = logger('server');

export function createContext(config: Config) {
  const store = new Store(config.dataDir);
  const stations = new Stations(store);
  const vt = new ViaggiaTreno({
    base: config.vtBase,
    userAgent: config.userAgent,
    limiter: new Limiter({ rps: config.vtMaxRps, concurrency: config.vtConcurrency }),
  });
  const italo = new Italo({ base: config.italoBase, userAgent: config.userAgent, limiter: new Limiter({ rps: 1, concurrency: 1 }) });
  const live = new LiveRegistry(store);
  let engine: PositionEngine | null = null;
  const rail = new RailGeometry({ store, dataDir: config.dataDir, onSegmentReady: (a, b) => engine?.invalidate(a, b) });
  engine = new PositionEngine({ stations, geometry: (a, b, ca, cb) => rail.get(a, b, ca, cb) });
  const analytics = new Analytics(store, stations, config);
  const replay = new Replay(store, engine);
  const sse = new SseHub();
  const hub = new LiveHub(live, engine, sse, config.pushIntervalS);
  const vtCollector = new VTCollector(vt, live, stations, config);
  const italoCollector = config.enableItalo ? new ItaloCollector(italo, live, stations, store, config) : null;
  return { config, store, stations, vt, italo, live, rail, engine, analytics, replay, sse, hub, vtCollector, italoCollector };
}

export type AppContext = ReturnType<typeof createContext>;

/** Loads the station registry, starts the collectors and the periodic jobs. Returns a stop function. */
export async function startBackground(ctx: AppContext): Promise<() => void> {
  const { config, store, stations, vt, live, rail, engine, analytics, hub, vtCollector, italoCollector } = ctx;
  const timers: NodeJS.Timeout[] = [];
  const every = (fn: () => void, ms: number) => timers.push(setInterval(fn, ms));
  const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms));

  log.info(`${stations.load()} stations in the local registry`);

  // Station registry: fetch on first run (blocking), refresh weekly in the background.
  const vtStations = () => stations.from('vt').length;
  const opts = { minStations: config.minStations };
  if (vtStations() < config.minStations) {
    log.info('downloading the station registry from ViaggiaTreno (first start)…');
    await stations.refreshFromVT(vt, { ...opts, force: true }).catch((e) => log.error(`station download failed: ${errorMessage(e)}`));
    if (vtStations() < config.minStations)
      log.error('station registry is empty: is ViaggiaTreno reachable from this machine? Retrying in the background every 10 minutes.');
  } else {
    stations.refreshFromVT(vt, opts).catch(() => {});
  }
  every(() => {
    stations.refreshFromVT(vt, { ...opts, force: vtStations() < config.minStations }).catch(() => {});
  }, 10 * 60000);
  const refreshWeights = () => {
    try {
      stations.setWeights(analytics.stationWeights());
    } catch (e) {
      log.warn(errorMessage(e));
    }
  };
  refreshWeights();

  live.restore(stations);
  vtCollector.start();
  italoCollector?.start();
  hub.start();

  // Track geometry
  if (config.railGeometry !== 'off') {
    if (rail.load()) engine.clear();
    else {
      later(async () => {
        try {
          const coords = stations
            .from('vt')
            .filter((s) => s.lat != null && s.lon != null)
            .map((s): LonLat => [s.lon as number, s.lat as number]);
          await rail.build({ stationCoords: coords, overpassUrls: config.overpassUrls });
          store.run('DELETE FROM seggeom');
          if (rail.load()) engine.clear();
        } catch (e) {
          rail.status = { ...rail.status, state: 'failed', error: errorMessage(e) };
          log.warn(`rail geometry build failed (${errorMessage(e)}); trains move in straight lines between stops. Retry with: pnpm rail:build`);
        }
      }, 90000);
    }
  }

  // Periodic jobs
  every(() => live.flush(), 5000);
  every(refreshWeights, 3600000);
  later(refreshWeights, 10 * 60000); // early on, history grows fast
  later(refreshWeights, 30 * 60000);
  const prune = () => {
    try {
      store.prune(addDays(today(), -config.retentionDays));
    } catch (e) {
      log.warn(`prune: ${errorMessage(e)}`);
    }
  };
  every(prune, 6 * 3600000);
  prune();

  return () => {
    for (const t of timers) clearInterval(t);
    vtCollector.stop();
    italoCollector?.stop();
    hub.stop();
    live.flush();
  };
}
