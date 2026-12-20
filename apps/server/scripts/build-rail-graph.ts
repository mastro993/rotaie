// Builds (or rebuilds) data/rail-graph.bin from OpenStreetMap, for trains that follow the rails.
// Usage: pnpm rail:build   (restart the server afterwards, or it picks the file up on next start)
import { loadConfig } from '../src/config';
import { Store } from '../src/db';
import type { LonLat } from '../src/geo';
import { Limiter } from '../src/limiter';
import { RailGeometry } from '../src/railgraph';
import { Stations } from '../src/stations';
import { ViaggiaTreno } from '../src/upstream/viaggiatreno';

const config = loadConfig();
const store = new Store(config.dataDir);
const stations = new Stations(store);
stations.load();
if (stations.from('vt').length < config.minStations) {
  console.log('Station registry missing: downloading it from ViaggiaTreno first…');
  const vt = new ViaggiaTreno({ base: config.vtBase, userAgent: config.userAgent, limiter: new Limiter({ rps: 3, concurrency: 2 }) });
  await stations.refreshFromVT(vt, { force: true, minStations: config.minStations });
}
const coords = stations
  .from('vt')
  .filter((s) => s.lat != null && s.lon != null)
  .map((s): LonLat => [s.lon as number, s.lat as number]);
if (!coords.length) {
  console.error('No stations with coordinates: cannot decide which area to download.');
  process.exit(1);
}

const rail = new RailGeometry({ store, dataDir: config.dataDir });
const started = Date.now();
const res = await rail.build({ stationCoords: coords, overpassUrls: config.overpassUrls });
// Old cached segments were computed without (or with an older) graph: drop them.
store.run('DELETE FROM seggeom');
console.log(
  `Done in ${Math.round((Date.now() - started) / 60000)} min: ${res.nodes.toLocaleString()} nodes, ${res.edges.toLocaleString()} edges. Restart the server to use it.`,
);
