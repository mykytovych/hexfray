import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AddressLimits } from '../src/game/address-limits.ts';
import { GameStore } from '../src/game/game-store.ts';
import type { Limits } from '../src/game/limits.ts';
import { createRedisClient, type GameRedis } from '../src/game/redis.ts';
import { NO_LIMITS } from './support/no-limits.ts';

const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
let redis: GameRedis;
/** A second connection, as another server would have it. */
let otherRedis: GameRedis;
let slug: string;

beforeAll(async () => {
  [redis, otherRedis] = [createRedisClient(url), createRedisClient(url)];
  for (const client of [redis, otherRedis]) {
    client.on('error', () => undefined);
    await client.connect();
  }
});

beforeEach(() => {
  slug = `test-${randomUUID()}`;
});

afterEach(async () => {
  await redis.del(await redis.keys(`hexfray:{${slug}}:*`));
});

afterAll(async () => {
  await Promise.all([redis.close(), otherRedis.close()]);
});

async function createStores(limits: Partial<Limits>): Promise<[GameStore, GameStore]> {
  const options = { limits: { ...NO_LIMITS, ...limits } };
  const store = new GameStore(redis, slug, options);
  await store.replaceState({ matchId: 1, epoch: 'a', seq: 0, cellCount: 1000, cells: [] });
  return [store, new GameStore(otherRedis, slug, options)];
}

const newPlayer = (teamId = 1) => ({ id: randomUUID(), teamId });
const count = (results: { status: string }[], status: string) =>
  results.filter((result) => result.status === status).length;

describe('captures of one player', () => {
  it('need a pause between them', async () => {
    const [store] = await createStores({ captureCooldownMs: 200 });
    const player = newPlayer();
    await expect(store.capture(0, 'r', player, 'a')).resolves.toMatchObject({
      status: 'captured',
      nextCaptureInMs: 200,
    });
    const limited = await store.capture(1, 'r', player, 'a');
    if (limited.status !== 'limited') throw new Error('The capture was not limited');
    expect(limited.scope).toBe('player');
    expect(limited.retryAfterMs).toBeGreaterThan(0);
    expect(limited.retryAfterMs).toBeLessThanOrEqual(200);
    await sleep(limited.retryAfterMs + 5);
    await expect(store.capture(1, 'r', player, 'a')).resolves.toMatchObject({ status: 'captured' });
  });

  it('are limited by the burst, even for many requests at once on two servers', async () => {
    const stores = await createStores({ playerCaptures: { burst: 10, refillMs: 60_000 } });
    const player = newPlayer();
    const results = await Promise.all(
      Array.from({ length: 200 }, (_, cell) =>
        (stores[cell % 2] ?? stores[0]).capture(cell, 'r', player, 'a'),
      ),
    );
    expect(count(results, 'captured')).toBe(10);
    expect(count(results, 'limited')).toBe(190);
  });

  it('become possible again one by one', async () => {
    const [store] = await createStores({ playerCaptures: { burst: 2, refillMs: 300 } });
    const player = newPlayer();
    await store.capture(0, 'r', player, 'a');
    const last = await store.capture(1, 'r', player, 'a');
    if (last.status !== 'captured') throw new Error('The burst was too small');
    expect(last.nextCaptureInMs).toBeGreaterThan(200);
    await sleep(last.nextCaptureInMs + 5);
    await expect(store.capture(2, 'r', player, 'a')).resolves.toMatchObject({ status: 'captured' });
    await expect(store.capture(3, 'r', player, 'a')).resolves.toMatchObject({ status: 'limited' });
  });

  it('do not count when they are rejected', async () => {
    const [store] = await createStores({ playerCaptures: { burst: 2, refillMs: 60_000 } });
    const player = newPlayer();
    await store.capture(0, 'r', player, 'a');
    for (let i = 0; i < 5; i++) await store.capture(0, 'r', player, 'a');
    await expect(store.capture(1, 'r', player, 'a')).resolves.toMatchObject({ status: 'captured' });
  });

  it('keep a long cooldown although the bucket is full earlier', async () => {
    const [store] = await createStores({ captureCooldownMs: 60_000 });
    const player = newPlayer();
    await store.capture(0, 'r', player, 'a');
    const ttl = await redis.pTTL(`hexfray:{${slug}}:limit:captures:player:${player.id}`);
    expect(ttl).toBeGreaterThan(59_000);
  });

  it('stay limited when Redis is rebuilt', async () => {
    const [store] = await createStores({ playerCaptures: { burst: 1, refillMs: 60_000 } });
    const player = newPlayer();
    await store.capture(0, 'r', player, 'a');
    await store.replaceState({ matchId: 1, epoch: 'b', seq: 0, cellCount: 1000, cells: [] });
    await expect(store.capture(0, 'r', player, 'a')).resolves.toMatchObject({ status: 'limited' });
  });
});

describe('captures from one address', () => {
  it('are limited for all its players together, but not for others', async () => {
    const [store] = await createStores({ addressCaptures: { burst: 5, refillMs: 60_000 } });
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, cell) => store.capture(cell, 'r', newPlayer(), 'a')),
    );
    expect(count(results, 'captured')).toBe(5);
    expect(results.at(-1)).toMatchObject({ status: 'limited', scope: 'address' });
    await expect(store.capture(50, 'r', newPlayer(), 'b')).resolves.toMatchObject({
      status: 'captured',
    });
  });
});

describe('joins', () => {
  it('are limited per address', async () => {
    const addressJoins = { burst: 3, refillMs: 60_000 };
    const limits = new AddressLimits(redis, slug, { ...NO_LIMITS, addressJoins });
    const waits = await Promise.all(Array.from({ length: 5 }, () => limits.join('a')));
    expect(waits.filter((wait) => wait === 0)).toHaveLength(3);
    expect(Math.max(...waits)).toBeGreaterThan(59_000);
    await expect(limits.join('b')).resolves.toBe(0);
  });
});

describe('connections', () => {
  const createLimits = (client: GameRedis) =>
    new AddressLimits(client, slug, { ...NO_LIMITS, addressConnections: 2 });

  it('are counted across servers', async () => {
    const [first, second] = [createLimits(redis), createLimits(otherRedis)];
    await expect(first.openConnection('a', '1', 60_000)).resolves.toBe(true);
    await expect(second.openConnection('a', '2', 60_000)).resolves.toBe(true);
    await expect(first.openConnection('a', '3', 60_000)).resolves.toBe(false);
    await expect(first.openConnection('b', '4', 60_000)).resolves.toBe(true);
    await second.closeConnection('a', '2');
    await expect(first.openConnection('a', '3', 60_000)).resolves.toBe(true);
  });

  it('of a crashed server stop counting, and renewed ones do not', async () => {
    const limits = createLimits(redis);
    await limits.openConnection('a', 'crashed', 150);
    await limits.openConnection('a', 'alive', 150);
    await limits.renewConnections([{ address: 'a', id: 'alive' }], 60_000);
    await expect(limits.openConnection('a', 'new', 60_000)).resolves.toBe(false);
    await sleep(170);
    await expect(limits.openConnection('a', 'new', 60_000)).resolves.toBe(true);
    await expect(limits.openConnection('a', 'another', 60_000)).resolves.toBe(false);
  });
});
