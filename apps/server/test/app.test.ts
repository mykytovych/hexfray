import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { AddressLimits } from '../src/game/address-limits.ts';
import { CityMirror } from '../src/game/city-mirror.ts';
import { GameStore } from '../src/game/game-store.ts';
import { createRedisClient } from '../src/game/redis.ts';
import { checkReadiness, type Probe } from '../src/readiness.ts';

const up: Probe = () => Promise.resolve();
const down: Probe = () => Promise.reject(new Error('connection refused'));
const hanging: Probe = () => new Promise(() => undefined);

// These endpoints use neither the city nor the game, and both clients only
// connect when asked to.
const redis = createRedisClient('redis://localhost');
const store = new GameStore(redis, 'test');
const unused = {
  db: new pg.Pool(),
  citySlug: 'test',
  store,
  mirror: new CityMirror({ redis, store, log: console }),
  addressLimits: new AddressLimits(redis, 'test'),
  sessionSecret: 'a secret that only exists in this test',
};

describe('GET /api/health', () => {
  it('stays healthy while dependencies are down', async () => {
    const app = buildApp({ ...unused, probes: { postgres: down, redis: down } });
    const response = await app.inject('/api/health');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });
});

describe('GET /api/ready', () => {
  it('returns 200 when every dependency answers', async () => {
    const app = buildApp({ ...unused, probes: { postgres: up, redis: up } });
    const response = await app.inject('/api/ready');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ready',
      checks: { postgres: 'up', redis: 'up' },
    });
  });

  it('returns 503 and names the dependency that is down', async () => {
    const app = buildApp({ ...unused, probes: { postgres: up, redis: down } });
    const response = await app.inject('/api/ready');
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: 'unavailable',
      checks: { postgres: 'up', redis: 'down' },
    });
  });
});

describe('checkReadiness', () => {
  it('reports a dependency that never answers as down', async () => {
    const readiness = await checkReadiness({ postgres: hanging, redis: up }, 10);
    expect(readiness.checks).toEqual({ postgres: 'down', redis: 'up' });
  });
});
