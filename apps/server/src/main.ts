// Rotaie server entry point.
import { buildApp } from './app';
import { loadConfig } from './config';
import { createContext, startBackground } from './context';
import { logger, setLogLevel } from './log';

const log = logger('server');

async function main() {
  const config = loadConfig();
  setLogLevel(config.logLevel);
  const ctx = createContext(config);
  const stopBackground = await startBackground(ctx);
  const app = await buildApp(ctx);
  await app.listen({ port: config.port, host: config.host });
  log.info(`Rotaie on http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`);

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    log.info('shutting down, saving state…');
    try {
      stopBackground();
      await app.close();
      ctx.store.close();
    } catch {
      /* ignore */
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
