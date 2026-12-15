// Builds (or rebuilds) data/rail-graph.bin from OpenStreetMap, for trains that follow the rails.
// Usage: npm run rail:build   (restart the server afterwards, or it picks the file up on next start)
import { config } from '../src/config.js';
import { Store } from '../src/db.js';
import { Stations } from '../src/stations.js';
import { RailGeometry } from '../src/railgraph.js';
import { Limiter } from '../src/limiter.js';
import { ViaggiaTreno } from '../src/upstream/viaggiatreno.js';

const store = new Store(config.dataDir);
const stations = new Stations(store);
stations.load();
if ([...stations.byCode.values()].filter(s => s.src === 'vt').length < config.minStations) {
  console.log('Station registry missing: downloading it from ViaggiaTreno first…');
  const vt = new ViaggiaTreno({ base: config.vtBase, userAgent: config.userAgent, limiter: new Limiter({ rps: 3, concurrency: 2 }) });
  await stations.refreshFromVT(vt, { force: true, minStations: config.minStations });
}
const coords = [...stations.byCode.values()].filter(s => s.lat != null && s.src === 'vt').map(s => [s.lon, s.lat]);
if (!coords.length) { console.error('No stations with coordinates: cannot decide which area to download.'); process.exit(1); }

const rail = new RailGeometry({ store, dataDir: config.dataDir });
const started = Date.now();
const res = await rail.build({ stationCoords: coords, overpassUrls: config.overpassUrls });
// Old cached segments were computed without (or with an older) graph: drop them.
store.run('DELETE FROM seggeom');
console.log(`Done in ${Math.round((Date.now() - started) / 60000)} min: ${res.nodes.toLocaleString()} nodes, ${res.edges.toLocaleString()} edges. Restart the server to use it.`);
