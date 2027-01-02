import { describe, expect, it } from 'vitest';
import { migrate } from '../src/db/migrate.ts';
import { createTestDatabase } from './support/test-database.ts';

describe('migrations', () => {
  it('can be reverted and applied again', async () => {
    const db = await createTestDatabase();
    try {
      const reverted = await migrate({ databaseUrl: db.url, direction: 'down', count: 3 });
      const { rows } = await db.client.query(
        "SELECT to_regclass('cells') AS cells, to_regclass('captures') AS captures",
      );
      expect(rows).toEqual([{ cells: null, captures: null }]);
      const applied = await migrate({ databaseUrl: db.url, direction: 'up' });
      expect(applied).toEqual(reverted.toReversed());
    } finally {
      await db.drop();
    }
  }, 20_000);
});
