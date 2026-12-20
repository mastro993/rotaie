// Demo mode: runs the app against the local mock upstream with synthetic history.
// Useful to try the UI or develop without touching the real services.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data-demo');
const env = {
  ...process.env,
  DATA_DIR: dataDir, VT_BASE: 'http://127.0.0.1:9090/infomobilita/resteasy/viaggiatreno', ITALO_BASE: 'http://127.0.0.1:9090',
  MIN_STATIONS: '10', RAIL_GEOMETRY: 'off', TRACK_INTERVAL_S: process.env.TRACK_INTERVAL_S || '30', VT_MAX_RPS: '20', PORT: process.env.PORT || '8736',
};
const run = (args, opts = {}) => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', ...args], { cwd: root, env, stdio: 'inherit', ...opts });

const mock = run(['tools/mock-upstream.js']);
if (!fs.existsSync(path.join(dataDir, 'rotaie.sqlite'))) {
  await new Promise((resolve) => run(['tools/seed-history.js', '21']).on('exit', resolve));
}
const server = run(['src/server.js']);
const stop = () => { mock.kill(); server.kill(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
