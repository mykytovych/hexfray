import { isValidCell } from 'h3-js';
import type { ClientBase, Pool } from 'pg';
import { h3ToBigint } from '../geo/h3-index.ts';

/** Area on the map, in degrees. */
export interface Bounds {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

/** A cell without its geometry. */
export interface Cell {
  readonly id: number;
  /** H3 index in its usual text form. */
  readonly h3Index: string;
}

/**
 * Finds the cells of a city that touch an area.
 *
 * `ST_Intersects` first compares bounding boxes through the GiST index and
 * then checks the exact shape of the few candidates that are left. Wrapping
 * `geom` in another function would make the index unusable.
 *
 * Parameters: city id, west, south, east, north.
 */
export const CELLS_IN_BOUNDS_SQL = `
  SELECT id, to_hex(h3_index) AS "h3Index"
    FROM cells
   WHERE city_id = $1
     AND ST_Intersects(geom, ST_MakeEnvelope($2, $3, $4, $5, 4326))`;

/** Runs {@link CELLS_IN_BOUNDS_SQL}. */
export async function findCellsInBounds(
  db: Pool | ClientBase,
  cityId: number,
  { west, south, east, north }: Bounds,
): Promise<Cell[]> {
  const result = await db.query<Cell>(CELLS_IN_BOUNDS_SQL, [cityId, west, south, east, north]);
  return result.rows;
}

/**
 * Looks up a cell by its H3 index.
 *
 * @param h3Index - Untrusted input, for example from a client.
 * @returns `undefined` when the index is malformed or the cell is not part of
 * the city. The grid only holds cells inside the boundary, so this is also the
 * boundary check.
 */
export async function findCell(
  db: Pool | ClientBase,
  cityId: number,
  h3Index: string,
): Promise<Cell | undefined> {
  if (!isValidCell(h3Index)) return undefined;
  const result = await db.query<Cell>(
    'SELECT id, to_hex(h3_index) AS "h3Index" FROM cells WHERE city_id = $1 AND h3_index = $2',
    [cityId, h3ToBigint(h3Index)],
  );
  return result.rows[0];
}
