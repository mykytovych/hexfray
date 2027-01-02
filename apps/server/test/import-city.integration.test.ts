import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { importCity } from '../src/db/import-city.ts';
import { loadCity } from '../src/geo/city-file.ts';
import { buildGrid } from '../src/geo/grid.ts';
import { square, testCity } from './support/test-city.ts';
import { createTestDatabase, type TestDatabase } from './support/test-database.ts';

let db: TestDatabase;
let cityId: number;

async function readCityId(): Promise<number> {
  const result = await db.client.query<{ id: number }>("SELECT id FROM cities WHERE slug = 'test'");
  const id = result.rows[0]?.id;
  if (id === undefined) throw new Error('The test city is missing');
  return id;
}

beforeAll(async () => {
  db = await createTestDatabase();
}, 20_000);

afterAll(async () => {
  await db.drop();
});

beforeEach(async () => {
  await db.client.query('DELETE FROM matches');
  await db.client.query('DELETE FROM cities');
  await importCity(db.client, testCity());
  cityId = await readCityId();
});

describe('importCity', () => {
  it('stores every cell with a gapless ordinal in H3 order', async () => {
    const expected = buildGrid(testCity()).map((cell) => cell.h3Index);
    const { rows } = await db.client.query<{ ordinal: number; h3: string }>(
      'SELECT ordinal, to_hex(h3_index) AS h3 FROM cells ORDER BY ordinal',
    );
    expect(rows.map((row) => row.h3)).toEqual(expected);
    expect(rows.map((row) => row.ordinal)).toEqual(expected.map((_h3, index) => index));
  });

  it('changes nothing when the same city is imported again', async () => {
    const before = await db.client.query('SELECT id, h3_index FROM cells ORDER BY id');
    const result = await importCity(db.client, testCity());
    const after = await db.client.query('SELECT id, h3_index FROM cells ORDER BY id');
    expect(result).toEqual({ status: 'unchanged', cellCount: before.rowCount });
    expect(after.rows).toEqual(before.rows);
  });

  it('replaces the grid when the boundary changes', async () => {
    const smaller = testCity({ polygons: [[square(30.5, 50.45, 0.01, 0.01)]] });
    const result = await importCity(db.client, smaller);
    expect(result).toEqual({ status: 'replaced', cellCount: buildGrid(smaller).length });
  });

  it('keeps the grid when a match already uses it', async () => {
    await db.client.query('INSERT INTO matches (city_id) VALUES ($1)', [cityId]);
    const smaller = testCity({ polygons: [[square(30.5, 50.45, 0.01, 0.01)]] });
    await expect(importCity(db.client, smaller)).rejects.toThrow('matches already use it');
    const { rows } = await db.client.query('SELECT count(*)::int AS count FROM cells');
    expect(rows).toEqual([{ count: buildGrid(testCity()).length }]);
  });

  it('rejects a self-intersecting boundary and keeps the old city', async () => {
    const bowtie = testCity({
      polygons: [
        [
          [
            [30.5, 50.45],
            [30.52, 50.46],
            [30.52, 50.45],
            [30.5, 50.46],
            [30.5, 50.45],
          ],
        ],
      ],
    });
    await expect(importCity(db.client, bowtie)).rejects.toThrow('cities_boundary_valid');
    await expect(readCityId()).resolves.toBe(cityId);
  });

  it('imports all of Kyiv', async () => {
    const result = await importCity(db.client, await loadCity('kyiv'));
    expect(result).toEqual({ status: 'created', cellCount: 58_117 });
    const { rows } = await db.client.query(
      `SELECT count(*)::int AS outside
         FROM cells JOIN cities ON cities.id = city_id
        WHERE slug = 'kyiv' AND NOT ST_Covers(boundary, ST_Centroid(geom))`,
    );
    expect(rows).toEqual([{ outside: 0 }]);
  }, 30_000);
});
