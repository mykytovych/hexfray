import pg from 'pg';
import { createClient } from 'redis';
import type { Config } from './config.ts';
import type { Probes } from './readiness.ts';

/** Receives connection errors that happen outside of a request. */
export type ErrorListener = (dependency: keyof Probes, error: unknown) => void;

/** Open connections to PostgreSQL and Redis. */
export interface Dependencies {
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
  });
  pool.on('error', (error) => {
    onError('postgres', error);
  });

  // Without the offline queue, commands fail at once while Redis is down
  // instead of piling up in memory until it returns.
  const redis = createClient({ url: config.REDIS_URL, disableOfflineQueue: true });
  redis.on('error', (error: unknown) => {
    onError('redis', error);
  });
  redis.connect().catch((error: unknown) => {
    onError('redis', error);
  });

  return {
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
