import { randomUUID } from 'node:crypto';
import type { Player } from '@hexfray/shared';
import { createPlayer } from '../../src/db/players.ts';
import { importCity } from '../../src/db/import-city.ts';
import { CityMirror } from '../../src/game/city-mirror.ts';
import { GameStore } from '../../src/game/game-store.ts';
import { MatchKeeper, type KeeperLog } from '../../src/game/match-keeper.ts';
import { createRedisClient, type GameRedis } from '../../src/game/redis.ts';
import { NO_LIMITS } from './no-limits.ts';
import { testCity } from './test-city.ts';
import { createTestDatabase, type TestDatabase } from './test-database.ts';

const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

/** A game with its own database and its own keys in Redis. */
export interface TestGame {
  readonly db: TestDatabase;
  readonly redis: GameRedis;
  readonly store: GameStore;
  readonly citySlug: string;
  readonly cityId: number;
  readonly cellCount: number;
  /** All keys that the game may use in Redis. */
  keys(): Promise<string[]>;
  createKeeper(log?: Partial<KeeperLog>): MatchKeeper;
  /** Creates a mirror as another server would have it. */
  createMirror(checkMs?: number): CityMirror;
  createPlayer(teamId: number): Promise<Player>;
  /** Stops keepers and removes all data. */
  close(): Promise<void>;
}

/** Creates a small city with an empty game. */
export async function createTestGame(): Promise<TestGame> {
  // The slug is part of every Redis key, so test files cannot collide.
  const citySlug = `test-${randomUUID()}`;
  const db = await createTestDatabase();
  const { cellCount } = await importCity(
    db.client,
    testCity({ slug: citySlug, regionResolution: 8 }),
  );
  const city = await db.client.query<{ id: number }>('SELECT id FROM cities');
  const cityId = city.rows[0]?.id;
  if (cityId === undefined) throw new Error('The test city is missing');

  const redis = createRedisClient(redisUrl);
  redis.on('error', () => undefined);
  await redis.connect();
  const keepers: MatchKeeper[] = [];
  const mirrors: CityMirror[] = [];
  const keys = () => redis.keys(`hexfray:{${citySlug}}:*`);

  return {
    db,
    redis,
    store: new GameStore(redis, citySlug, { limits: NO_LIMITS }),
    citySlug,
    cityId,
    cellCount,
    keys,
    createKeeper(log) {
      const silent = () => undefined;
      const keeper = new MatchKeeper({
        databaseUrl: db.url,
        citySlug,
        store: new GameStore(redis, citySlug),
        log: { info: silent, warn: silent, error: silent, ...log },
        idleMs: 10,
        retryMs: 50,
      });
      keepers.push(keeper);
      return keeper;
    },
    createMirror(checkMs = 60_000) {
      const silent = () => undefined;
      const mirror = new CityMirror({
        redis,
        store: new GameStore(redis, citySlug),
        log: { warn: silent, error: silent },
        checkMs,
      });
      mirrors.push(mirror);
      return mirror;
    },
    async createPlayer(teamId) {
      const player = await createPlayer(db.client, `Player ${teamId}`, teamId);
      if (!player) throw new Error(`There is no team ${teamId}`);
      return player;
    },
    async close() {
      await Promise.all([...keepers, ...mirrors].map((worker) => worker.stop()));
      const names = await keys();
      if (names.length > 0) await redis.del(names);
      await redis.close();
      await db.drop();
    },
  };
}
