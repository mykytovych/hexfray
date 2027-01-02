import pg from 'pg';
import type { Config } from './config.ts';
import { createRedisClient, type GameRedis } from './game/redis.ts';
import type { Probes } from './readiness.ts';

/** Receives connection errors that happen outside of a request. */
export type ErrorListener = (dependency: keyof Probes, error: unknown) => void;

/** Open connections to PostgreSQL and Redis. */
export interface Dependencies {
  readonly pool: pg.Pool;
  readonly redis: GameRedis;
  readonly probes: Probes;
  /** Closes all connections. */
  close(): Promise<void>;
}

/**
 * Connects to PostgreSQL and Redis. Does not wait for either of them: the
 * server starts anyway and reports the missing one through `/api/ready`.
 *
 * @param config - Settings with the connection strings.
 * @param onError - Called for background connection errors. Both clients emit
 * an `error` event that would otherwise crash the process.
 */
export function connectDependencies(
  config: Pick<Config, 'DATABASE_URL' | 'REDIS_URL'>,
  onError: ErrorListener,
): Dependencies {
  const pool = new pg.Pool({
    connectionString: config.DATABASE_URL,
    connectionTimeoutMillis: 2000,
    // Our queries are short, and starting a parallel worker costs more than it
    // saves. The planner still picks one for viewport queries because it
    // overestimates the cost of ST_Intersects. See docs/geodata.md.
    options: '-c max_parallel_workers_per_gather=0',
  });
  pool.on('error', (error) => {
    onError('postgres', error);
  });

  const redis = createRedisClient(config.REDIS_URL);
  redis.on('error', (error: unknown) => {
    onError('redis', error);
  });
  redis.connect().catch((error: unknown) => {
    onError('redis', error);
  });

  return {
    pool,
    redis,
    probes: {
      // Asking for the PostGIS version also proves the extension is installed.
      postgres: () => pool.query('SELECT postgis_version()'),
      redis: () => redis.ping(),
    },
    async close() {
      redis.destroy();
      await pool.end();
    },
  };
}
