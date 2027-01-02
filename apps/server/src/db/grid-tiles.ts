import { GRID_TILES } from '@hexfray/shared';
import type { Database } from './database.ts';

/**
 * Increase this when {@link GRID_TILE_SQL} changes what a tile contains.
 * Browsers keep tiles forever, and a new number gives them new URLs.
 */
const TILE_FORMAT = 1;

/** A city as stored in the database. */
export interface StoredCity {
  readonly id: number;
  readonly slug: string;
  readonly name: string;
  readonly bounds: [west: number, south: number, east: number, north: number];
  /** Changes whenever the grid tiles of the city change. */
  readonly tilesVersion: string;
}

/** Position of a tile in the usual web map scheme. */
export interface TileCoordinates {
  readonly z: number;
  readonly x: number;
  readonly y: number;
}

/** Looks up a city, or returns `undefined` when it was not imported. */
export async function findCity(db: Database, slug: string): Promise<StoredCity | undefined> {
  const result = await db.query<StoredCity>(
    // The id is part of the version because a new import assigns new cell ids,
    // and the boundary because ids start over in a new database.
    `SELECT id, slug, name,
            ARRAY[ST_XMin(boundary), ST_YMin(boundary),
                  ST_XMax(boundary), ST_YMax(boundary)] AS bounds,
            concat_ws('-', $2::int, id, h3_resolution,
                      left(md5(ST_AsBinary(boundary)), 8)) AS "tilesVersion"
       FROM cities
      WHERE slug = $1`,
    [slug, TILE_FORMAT],
  );
  return result.rows[0];
}

/**
 * Builds one vector tile with the cells and the outline of a city.
 *
 * - `ST_TileEnvelope` returns the area of the tile in Web Mercator meters.
 * - Cells are stored in degrees, so the area is converted to degrees to find
 *   them. Converting every cell instead would make the index unusable.
 * - The margin includes cells just outside the tile. Without it their borders
 *   would be cut off visibly at tile edges.
 * - `ST_AsMVTGeom` moves the shapes into the coordinates of the tile, and
 *   `ST_AsMVT` encodes all rows as one layer.
 *
 * Parameters: city id, z, x, y.
 */
export const GRID_TILE_SQL = `
  WITH tile AS (
    SELECT ST_TileEnvelope($2, $3, $4) AS envelope,
           ST_Transform(ST_TileEnvelope($2, $3, $4, margin => 64.0 / 4096), 4326) AS area
  ),
  cell_shapes AS (
    SELECT cells.id,
           ST_AsMVTGeom(ST_Transform(geom, 3857), envelope, 4096, 64) AS geom
      FROM cells, tile
     WHERE city_id = $1 AND geom && area
  ),
  outline AS (
    SELECT ST_AsMVTGeom(ST_Transform(ST_Boundary(boundary), 3857), envelope, 4096, 64) AS geom
      FROM cities, tile
     WHERE cities.id = $1 AND boundary && area
  )
  SELECT (SELECT ST_AsMVT(cell_shapes, '${GRID_TILES.cellsLayer}', 4096, 'geom', 'id')
            FROM cell_shapes WHERE geom IS NOT NULL)
      || (SELECT ST_AsMVT(outline, '${GRID_TILES.boundaryLayer}', 4096, 'geom')
            FROM outline WHERE geom IS NOT NULL) AS tile`;

/**
 * Runs {@link GRID_TILE_SQL}.
 *
 * @returns The encoded tile, which is empty outside the city.
 */
export async function buildGridTile(
  db: Database,
  cityId: number,
  { z, x, y }: TileCoordinates,
): Promise<Buffer> {
  const result = await db.query<{ tile: Buffer }>(GRID_TILE_SQL, [cityId, z, x, y]);
  return result.rows[0]?.tile ?? Buffer.alloc(0);
}
