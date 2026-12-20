// HTTP API through Fastify's inject: routing, validation and error shapes, no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConfigResponse, StationsResponse } from '@rotaie/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { type AppContext, createContext } from '../src/context';

let ctx: AppContext;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rotaie-api-'));
  ctx = createContext(loadConfig({ DATA_DIR: dir, WEB_DIR: path.join(dir, 'no-web'), LOG_LEVEL: 'error' }));
  ctx.stations.load();
  app = await buildApp(ctx);
});

afterAll(async () => {
  await app.close();
  ctx.store.close();
});

describe('api', () => {
  it('serves the client config', async () => {
    const r = await app.inject('/api/config');
    expect(r.statusCode).toBe(200);
    const body = r.json<ConfigResponse>();
    expect(body.onTimeMin).toBeTypeOf('number');
    expect(body.pushIntervalS).toBeGreaterThan(0);
  });

  it('lists stations (empty registry)', async () => {
    const r = await app.inject('/api/stations');
    expect(r.statusCode).toBe(200);
    expect(r.json<StationsResponse>().stations).toEqual([]);
  });

  it('answers unknown trains and endpoints with JSON errors', async () => {
    const train = await app.inject('/api/train/nope');
    expect(train.statusCode).toBe(404);
    expect(train.json()).toEqual({ error: 'Train not found' });
    const unknown = await app.inject('/api/nope');
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toHaveProperty('error');
  });

  it('validates query parameters', async () => {
    const r = await app.inject('/api/replay');
    expect(r.statusCode).toBe(400);
    expect(r.json<{ error: string }>().error).toMatch(/t/);
  });

  it('returns an empty live snapshot before the collectors start', async () => {
    const r = await app.inject('/api/live');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ metas: [], pos: [] });
  });

  it('serves the network overview for a day with no data', async () => {
    const r = await app.inject('/api/overview?date=2026-01-05');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ date: '2026-01-05', summary: { runs: 0 } });
  });
});
