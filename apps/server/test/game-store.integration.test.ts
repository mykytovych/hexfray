import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GameStore } from '../src/game/game-store.ts';
import { createRedisClient, type GameRedis } from '../src/game/redis.ts';
import { NO_LIMITS } from './support/no-limits.ts';

const CELLS = 50;
const slug = `test-${randomUUID()}`;
const ada = { id: randomUUID(), teamId: 1 };
const ben = { id: randomUUID(), teamId: 1 };
const cleo = { id: randomUUID(), teamId: 2 };

let redis: GameRedis;
let store: GameStore;

beforeAll(async () => {
  redis = createRedisClient(process.env.REDIS_URL ?? 'redis://localhost:6379');
  redis.on('error', () => undefined);
  await redis.connect();
  store = new GameStore(redis, slug, { limits: NO_LIMITS });
});

beforeEach(async () => {
  await store.replaceState({ matchId: 1, epoch: 'a', seq: 0, cellCount: CELLS, cells: [] });
});

afterAll(async () => {
  await redis.del(await redis.keys(`hexfray:{${slug}}:*`));
  await redis.close();
});

describe('capture', () => {
  it('gives a free cell to the team of the player', async () => {
    await expect(store.capture(7, 'r1', ada, 'test')).resolves.toMatchObject({
      status: 'captured',
      seq: 1,
    });
    const owners = (await store.readCity())?.owners;
    expect(owners?.length).toBe(CELLS);
    expect(owners?.[7]).toBe(1);
    expect(await store.readScores()).toEqual({
      teams: new Map([[1, 1]]),
      players: new Map([[ada.id, 1]]),
    });
  });

  it('moves the score when another team takes the cell', async () => {
    await store.capture(7, 'r1', ada, 'test');
    await store.capture(8, 'r1', ada, 'test');
    await expect(store.capture(7, 'r1', cleo, 'test')).resolves.toMatchObject({
      status: 'captured',
      seq: 3,
    });
    expect(await store.readScores()).toEqual({
      teams: new Map([
        [1, 1],
        [2, 1],
      ]),
      players: new Map([
        [ada.id, 1],
        [cleo.id, 1],
      ]),
    });
  });

  it('removes players who hold no cells from the ranking', async () => {
    await store.capture(7, 'r1', ada, 'test');
    await store.capture(7, 'r1', cleo, 'test');
    expect((await store.readScores()).players).toEqual(new Map([[cleo.id, 1]]));
  });

  it('rejects a cell that the team holds, even for another player', async () => {
    await store.capture(7, 'r1', ada, 'test');
    const rejected = { status: 'rejected', reason: 'already_owned' };
    await expect(store.capture(7, 'r1', ada, 'test')).resolves.toEqual(rejected);
    await expect(store.capture(7, 'r1', ben, 'test')).resolves.toEqual(rejected);
    expect((await store.readMeta())?.seq).toBe(1);
  });

  it('rejects a cell past the end of the city and does not grow the map', async () => {
    const rejected = { status: 'rejected', reason: 'unknown_cell' };
    await expect(store.capture(CELLS, 'r1', ada, 'test')).resolves.toEqual(rejected);
    expect((await store.readCity())?.owners.length).toBe(CELLS);
  });

  it('rejects everything while there is no state', async () => {
    await store.close();
    const rejected = { status: 'rejected', reason: 'unavailable' };
    await expect(store.capture(7, 'r1', ada, 'test')).resolves.toEqual(rejected);
  });

  it('stops when too many captures wait for PostgreSQL', async () => {
    const limited = new GameStore(redis, slug, { limits: NO_LIMITS, maxUnsavedEvents: 2 });
    await limited.capture(1, 'r1', ada, 'test');
    await limited.capture(2, 'r1', ada, 'test');
    const rejected = { status: 'rejected', reason: 'unavailable' };
    await expect(limited.capture(3, 'r1', ada, 'test')).resolves.toEqual(rejected);
    await limited.deleteEvents(await limited.readEvents(1));
    await expect(limited.capture(3, 'r1', ada, 'test')).resolves.toMatchObject({
      status: 'captured',
    });
  });

  it('records each capture with a readable time', async () => {
    const before = Date.now();
    await store.capture(7, 'r1', ada, 'test');
    const [event] = await store.readEvents(10);
    expect(event).toMatchObject({
      matchId: 1,
      seq: 1,
      cell: 7,
      playerId: ada.id,
      teamId: 1,
      previousTeamId: 0,
    });
    // Redis may run on another clock, but not on one that is a minute off.
    expect(Math.abs((event?.capturedAt ?? 0) - before)).toBeLessThan(60_000);
  });

  it('keeps scores correct when many players fight over the same cells', async () => {
    // Separate connections, because one connection sends commands in order.
    const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
    const clients = Array.from({ length: 8 }, () => createRedisClient(url));
    await Promise.all(clients.map((client) => client.on('error', () => undefined).connect()));
    try {
      const results = await Promise.all(
        clients.flatMap((client, index) => {
          const ownStore = new GameStore(client, slug, { limits: NO_LIMITS });
          const player = { id: randomUUID(), teamId: (index % 4) + 1 };
          return Array.from({ length: 500 }, () =>
            ownStore.capture(randomInt(CELLS), `r${randomInt(3)}`, player, 'test'),
          );
        }),
      );

      const captured = results.filter((result) => result.status === 'captured');
      expect(captured.length).toBeGreaterThan(1000);
      // Every number from 1 to the last one was given out exactly once.
      expect(captured.map((result) => result.seq).sort((a, b) => a - b)).toEqual(
        captured.map((_result, index) => index + 1),
      );

      const owners = [...((await store.readCity())?.owners ?? [])].filter((team) => team !== 0);
      const { teams, players } = await store.readScores();
      for (const [team, score] of teams) {
        expect(score).toBe(owners.filter((owner) => owner === team).length);
      }
      expect([...players.values()].reduce((sum, score) => sum + score, 0)).toBe(owners.length);
      expect(await store.readEvents(5000)).toHaveLength(captured.length);
    } finally {
      await Promise.all(clients.map((client) => client.close()));
    }
  });
});
