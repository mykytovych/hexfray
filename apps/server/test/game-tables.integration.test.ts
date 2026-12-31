import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importCity } from '../src/db/import-city.ts';
import { testCity } from './support/test-city.ts';
import { createTestDatabase, type TestDatabase } from './support/test-database.ts';

const INSERT_CAPTURE = `
  INSERT INTO captures (match_id, seq, region_seq, cell_id, player_id, team_id, captured_at)
  SELECT m.id, 1, 1, (SELECT min(id) FROM cells), p.id, p.team_id, now()
    FROM matches m, players p`;

describe('game tables', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
    await importCity(db.client, testCity());
    await db.client.query('INSERT INTO matches (city_id) SELECT id FROM cities');
    await db.client.query('INSERT INTO players (id, nickname, team_id) VALUES ($1, $2, 1)', [
      randomUUID(),
      'tester',
    ]);
    await db.client.query(INSERT_CAPTURE);
  }, 20_000);

  afterAll(async () => {
    await db.drop();
  });

  it('allow only one running match per city', async () => {
    const start = 'INSERT INTO matches (city_id) SELECT id FROM cities';
    await expect(db.client.query(start)).rejects.toThrow('matches_one_active_per_city_idx');
  });

  it('reject a capture that was already stored', async () => {
    await expect(db.client.query(INSERT_CAPTURE)).rejects.toThrow('captures_pkey');
  });

  it.each([
    'UPDATE captures SET team_id = 2',
    'DELETE FROM captures',
    'TRUNCATE captures',
    'TRUNCATE cities CASCADE',
  ])('refuse to rewrite the capture history: %s', async (sql) => {
    await expect(db.client.query(sql)).rejects.toThrow('append-only');
    const { rows } = await db.client.query('SELECT seq, team_id FROM captures');
    expect(rows).toEqual([{ seq: '1', team_id: 1 }]);
  });
});
