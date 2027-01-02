import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { migrate } from '../../src/db/migrate.ts';

const adminUrl = process.env.DATABASE_URL ?? 'postgres://hexfray:hexfray@localhost:5432/hexfray';

/** A migrated database that only one test file uses. */
export interface TestDatabase {
  readonly url: string;
  readonly client: pg.Client;
  /** Disconnects and deletes the database. */
  drop(): Promise<void>;
}

async function asAdmin(sql: string): Promise<void> {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(sql);
  } finally {
    await admin.end();
  }
}

/**
 * Creates a separate database, so tests never touch development data and test
 * files can run at the same time.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `hexfray_test_${randomUUID().replaceAll('-', '')}`;
  await asAdmin(`CREATE DATABASE ${name}`);

  const url = new URL(adminUrl);
  url.pathname = name;
  await migrate({ databaseUrl: url.href, direction: 'up' });

  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  return {
    url: url.href,
    client,
    async drop() {
      await client.end();
      await asAdmin(`DROP DATABASE ${name}`);
    },
  };
}
