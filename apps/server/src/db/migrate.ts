import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';

const migrationsDir = fileURLToPath(new URL('../../migrations', import.meta.url));

/** Options for {@link migrate}. */
export interface MigrateOptions {
  readonly databaseUrl: string;
  /** `up` applies migrations, `down` reverts them. */
  readonly direction: 'up' | 'down';
  /** How many to run. By default all pending ones, or the last one for `down`. */
  readonly count?: number;
  readonly log?: (message: string) => void;
}

/**
 * Applies or reverts database migrations in one transaction, so a failing file
 * leaves the schema as it was.
 *
 * @returns Names of the migrations that ran.
 */
export async function migrate(options: MigrateOptions): Promise<string[]> {
  const { databaseUrl, direction, count, log = () => undefined } = options;
  const migrations = await runner({
    databaseUrl,
    direction,
    ...(count === undefined ? {} : { count }),
    dir: migrationsDir,
    migrationsTable: 'schema_migrations',
    // Servers that are deployed together may migrate at the same time. The
    // second one waits and then finds nothing left to do.
    advisoryLockMode: 'wait',
    log,
  });
  return migrations.map((migration) => migration.name);
}
