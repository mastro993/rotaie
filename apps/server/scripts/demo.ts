// Demo mode: runs the server against the local mock upstream with synthetic history.
// Useful to try the app or develop without touching the real services.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMockUpstream } from './mock-upstream';
import { seedHistory } from './seed-history';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', '..');
const dataDir = path.join(root, 'data-demo');
const mockPort = Number(process.env.MOCK_PORT || 9090);

await startMockUpstream(mockPort);
console.log(`mock upstream on http://localhost:${mockPort}`);
if (!fs.existsSync(path.join(dataDir, 'rotaie.sqlite'))) seedHistory(dataDir, 21);

const server = spawn(
  process.execPath,
  [
    '--import',
    'tsx',
    '--disable-warning=ExperimentalWarning',
    ...(process.argv.includes('--watch') ? ['--watch'] : []),
    path.join(here, '..', 'src', 'main.ts'),
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      VT_BASE: `http://127.0.0.1:${mockPort}/infomobilita/resteasy/viaggiatreno`,
      ITALO_BASE: `http://127.0.0.1:${mockPort}`,
      MIN_STATIONS: '10',
      RAIL_GEOMETRY: 'off',
      TRACK_INTERVAL_S: process.env.TRACK_INTERVAL_S || '30',
      VT_MAX_RPS: '20',
      PORT: process.env.PORT || '8736',
    },
  },
);
const stop = () => {
  server.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', (code) => process.exit(code ?? 0));
