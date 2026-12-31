import { cellToBoundary, cellToParent, polygonToCells } from 'h3-js';
import type { City } from './city-file.ts';

/** One hexagon of a city grid. */
export interface GridCell {
  /** H3 index in its usual text form. */
  readonly h3Index: string;
  /** H3 index of the coarser cell that contains this one. */
  readonly regionH3: string;
  /** Outline in well-known text, the format PostGIS reads. */
  readonly wkt: string;
}

/**
 * Fills the area of a city with H3 cells.
 *
 * A cell belongs to the city when its center is inside the boundary. Cells at
 * the edge can stick out a little, but there is no overlap to argue about: a
 * cell is either part of the game or not.
 *
 * @returns Cells sorted by H3 index, so the same city always produces the same
 * order.
 */
export function buildGrid(
  city: Pick<City, 'polygons' | 'h3Resolution' | 'regionResolution'>,
): GridCell[] {
  const indexes = new Set(
    city.polygons.flatMap((polygon) => polygonToCells(polygon, city.h3Resolution, true)),
  );
  return [...indexes].sort().map((h3Index) => ({
    h3Index,
    regionH3: cellToParent(h3Index, city.regionResolution),
    wkt: toWkt(h3Index),
  }));
}

function toWkt(h3Index: string): string {
  const points = cellToBoundary(h3Index, true).map(([lng, lat]) => `${lng} ${lat}`);
  return `POLYGON((${points.join(',')}))`;
}
