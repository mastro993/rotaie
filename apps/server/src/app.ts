// The HTTP server: JSON API under /api, the live event stream, and the built web app.
import fs from 'node:fs';
import path from 'node:path';
import compress from '@fastify/compress';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError } from 'fastify';
import { registerRoutes } from './api/routes';
import type { AppContext } from './context';
import { logger } from './log';

const log = logger('http');

export async function buildApp(ctx: AppContext) {
  const app = Fastify({ logger: false, trustProxy: true, forceCloseConnections: true, routerOptions: { ignoreTrailingSlash: true } });

  await app.register(compress, { global: true, threshold: 1024, encodings: ['gzip', 'deflate'] });

  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) log.error(`${req.method} ${req.url}: ${err.stack ?? err.message}`);
    reply.code(status).send({ error: status >= 500 ? 'Internal error' : err.message });
  });

  await app.register(registerRoutes, { prefix: '/api', ctx });

  // The web app (built by Vite). In development Vite serves it and proxies /api here.
  const webDir = ctx.config.webDir;
  const hasWeb = fs.existsSync(path.join(webDir, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: webDir,
      wildcard: false,
      setHeaders(reply, file) {
        // Vite fingerprints everything under assets/, so it can be cached forever.
        if (file.includes(`${path.sep}assets${path.sep}`)) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
        else reply.header('Cache-Control', 'no-cache');
        // MapLibre's web worker is an .mjs file; browsers refuse a module served as text/plain.
        if (file.endsWith('.mjs')) reply.header('Content-Type', 'text/javascript; charset=utf-8');
      },
    });
  } else {
    log.info(`no web app in ${webDir}: serving the API only (run "pnpm build" to build it)`);
  }

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || req.url === '/api') return reply.code(404).send({ error: 'Unknown endpoint' });
    // Client-side routes (/trip, /network, …) all load the same page.
    if (hasWeb && (req.method === 'GET' || req.method === 'HEAD') && !path.extname(req.url.split('?')[0] ?? '')) {
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    }
    return reply.code(404).type('text/plain').send('Not found');
  });

  return app;
}
