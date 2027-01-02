import type { Region } from '@hexfray/shared';
import type { Database } from './database.ts';

/**
 * Returns the regions of a city in the order of their cells.
 *
 * Cells are numbered in H3 order, and cells with the same parent are next to
 * each other in this order. A region is therefore a range of numbers.
 */
export async function listRegions(db: Database, cityId: number): Promise<Region[]> {
  const result = await db.query<Region>(
    `SELECT to_hex(region_h3) AS id,
            min(ordinal) AS first,
            count(*)::int AS count,
            ARRAY[ST_XMin(ST_Extent(geom)), ST_YMin(ST_Extent(geom)),
                  ST_XMax(ST_Extent(geom)), ST_YMax(ST_Extent(geom))] AS bounds
       FROM cells
      WHERE city_id = $1
      GROUP BY region_h3
      ORDER BY first`,
    [cityId],
  );
  return result.rows;
}
