import { gridDisk } from 'h3-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findCell, findCellsInBounds } from '../src/db/cells.ts';
import { importCity } from '../src/db/import-city.ts';
import { buildGrid } from '../src/geo/grid.ts';
import { testCity } from './support/test-city.ts';
import { createTestDatabase, type TestDatabase } from './support/test-database.ts';

let db: TestDatabase;
let cityId: number;

beforeAll(async () => {
  db = await createTestDatabase();
  await importCity(db.client, testCity());
  const { rows } = await db.client.query<{ id: number }>('SELECT id FROM cities');
  if (!rows[0]) throw new Error('The test city is missing');
  cityId = rows[0].id;
}, 20_000);

afterAll(async () => {
  await db.drop();
});

describe('findCellsInBounds', () => {
  it('returns the whole grid for an area around the city', async () => {
    const bounds = { west: 30, south: 50, east: 31, north: 51 };
    const cells = await findCellsInBounds(db.client, cityId, bounds);
    expect(cells.map((cell) => cell.h3Index).sort()).toEqual(
      buildGrid(testCity()).map((cell) => cell.h3Index),
    );
  });

  it('returns only the cell under a tiny area', async () => {
    const [target] = buildGrid(testCity());
    if (!target) throw new Error('The grid is empty');
    const { rows } = await db.client.query<{ x: number; y: number }>(
      `SELECT ST_X(ST_Centroid(geom)) AS x, ST_Y(ST_Centroid(geom)) AS y
         FROM cells WHERE ordinal = 0`,
    );
    const center = rows[0];
    if (!center) throw new Error('The first cell is missing');
    const cells = await findCellsInBounds(db.client, cityId, {
      west: center.x - 1e-6,
      south: center.y - 1e-6,
      east: center.x + 1e-6,
      north: center.y + 1e-6,
    });
    expect(cells.map((cell) => cell.h3Index)).toEqual([target.h3Index]);
  });

  it('returns nothing outside the city', async () => {
    const bounds = { west: 2.3, south: 48.8, east: 2.4, north: 48.9 };
    await expect(findCellsInBounds(db.client, cityId, bounds)).resolves.toEqual([]);
  });
});

describe('findCell', () => {
  it('finds a cell of the city', async () => {
    const h3Index = buildGrid(testCity())[0]?.h3Index ?? '';
    await expect(findCell(db.client, cityId, h3Index)).resolves.toMatchObject({ h3Index });
  });

  it('rejects real cells just outside the boundary', async () => {
    const inside = new Set(buildGrid(testCity()).map((cell) => cell.h3Index));
    const outside = [...inside]
      .flatMap((h3Index) => gridDisk(h3Index, 1))
      .filter((h3Index) => !inside.has(h3Index));
    expect(outside.length).toBeGreaterThan(0);
    for (const h3Index of new Set(outside)) {
      await expect(findCell(db.client, cityId, h3Index)).resolves.toBeUndefined();
    }
  });

  it.each(['', 'not-a-cell', "' OR 1=1 --", 'ffffffffffffffff'])(
    'rejects malformed input %j',
    async (input) => {
      await expect(findCell(db.client, cityId, input)).resolves.toBeUndefined();
    },
  );
});
