import type { ClientBase } from 'pg';
import type { City } from '../geo/city-file.ts';
import { buildGrid, type GridCell } from '../geo/grid.ts';
import { h3ToBigint } from '../geo/h3-index.ts';

const BATCH_SIZE = 5000;

/** Outcome of {@link importCity}. */
export interface ImportResult {
  readonly status: 'created' | 'replaced' | 'unchanged';
  readonly cellCount: number;
}

/**
 * Stores a city and its grid. Importing the same city again changes nothing.
 *
 * Everything happens in one transaction, so other connections see either the
 * old grid or the complete new one.
 *
 * @param client - A single connection. A pool would spread the transaction
 * over several connections.
 * @throws Error when the boundary changed but matches already use the grid,
 * because their history refers to its cells.
 */
export async function importCity(client: ClientBase, city: City): Promise<ImportResult> {
  await client.query('BEGIN');
  try {
    const result = await importInTransaction(client, city);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function importInTransaction(client: ClientBase, city: City): Promise<ImportResult> {
  // Two imports at once would both find no city and both try to create it.
  await client.query("SELECT pg_advisory_xact_lock(hashtext('import-city'))");

  const geometry = JSON.stringify({ type: 'MultiPolygon', coordinates: city.polygons });
  const values = [city.slug, city.name, city.h3Resolution, city.regionResolution, geometry];

  const existing = await client.query<ExistingCity>(
    `SELECT c.id,
            c.h3_resolution = $2 AND c.region_resolution = $3
              AND c.boundary = ST_GeomFromGeoJSON($4) AS same_grid,
            EXISTS (SELECT FROM matches m WHERE m.city_id = c.id) AS has_matches,
            (SELECT count(*)::int FROM cells WHERE city_id = c.id) AS cell_count
       FROM cities c
      WHERE c.slug = $1`,
    [city.slug, city.h3Resolution, city.regionResolution, geometry],
  );
  const current = existing.rows[0];

  if (current?.same_grid) {
    await client.query('UPDATE cities SET name = $2 WHERE id = $1', [current.id, city.name]);
    return { status: 'unchanged', cellCount: current.cell_count };
  }
  if (current?.has_matches) {
    throw new Error(`The grid of "${city.slug}" cannot change because matches already use it`);
  }
  if (current) await client.query('DELETE FROM cities WHERE id = $1', [current.id]);

  const inserted = await client.query<{ id: number }>(
    `INSERT INTO cities (slug, name, h3_resolution, region_resolution, boundary)
     VALUES ($1, $2, $3, $4, ST_GeomFromGeoJSON($5))
     RETURNING id`,
    values,
  );
  const cityId = inserted.rows[0]?.id;
  if (cityId === undefined) throw new Error('The database returned no city id');

  const cells = buildGrid(city);
  if (cells.length === 0) throw new Error(`The boundary of "${city.slug}" contains no cells`);
  await insertCells(client, cityId, cells);

  // Gives the planner fresh statistics now instead of whenever autovacuum
  // runs. Without them it guesses and may choose a slow plan.
  await client.query('ANALYZE cells');
  return { status: current ? 'replaced' : 'created', cellCount: cells.length };
}

interface ExistingCity {
  id: number;
  same_grid: boolean;
  has_matches: boolean;
  cell_count: number;
}

async function insertCells(client: ClientBase, cityId: number, cells: GridCell[]): Promise<void> {
  for (let start = 0; start < cells.length; start += BATCH_SIZE) {
    const batch = cells.slice(start, start + BATCH_SIZE);
    // One array per column needs five parameters for any number of rows, while
    // a list of VALUES is limited to 65,535 parameters in total.
    await client.query(
      `INSERT INTO cells (city_id, ordinal, h3_index, region_h3, geom)
       SELECT $1, c.ordinal, c.h3_index, c.region_h3, ST_GeomFromText(c.wkt, 4326)
         FROM unnest($2::int[], $3::bigint[], $4::bigint[], $5::text[])
              AS c (ordinal, h3_index, region_h3, wkt)`,
      [
        cityId,
        batch.map((_cell, index) => start + index),
        batch.map((cell) => h3ToBigint(cell.h3Index)),
        batch.map((cell) => h3ToBigint(cell.regionH3)),
        batch.map((cell) => cell.wkt),
      ],
    );
  }
}
