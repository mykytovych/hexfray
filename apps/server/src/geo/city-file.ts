import { readFile } from 'node:fs/promises';
import { z } from 'zod';

const position = z.tuple([
  z.number().min(-180).max(180), // Longitude comes first in GeoJSON.
  z.number().min(-90).max(90),
]);
const ring = z.array(position).min(4);
const polygon = z.array(ring).min(1);

const cityFileSchema = z.object({
  type: z.literal('Feature'),
  properties: z.object({
    slug: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    /** H3 resolution of the cells that players capture. */
    h3Resolution: z.number().int().min(1).max(15),
    /** H3 resolution of the regions that clients subscribe to. */
    regionResolution: z.number().int().min(0).max(14),
  }),
  geometry: z.discriminatedUnion('type', [
    z.object({ type: z.literal('Polygon'), coordinates: polygon }),
    z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(polygon).min(1) }),
  ]),
});

/** Longitude and latitude in degrees. */
export type Position = z.infer<typeof position>;

/** Rings of a polygon: the outline first, then any holes. */
export type PolygonCoordinates = z.infer<typeof polygon>;

/** Definition of a playable city. */
export interface City {
  readonly slug: string;
  readonly name: string;
  readonly h3Resolution: number;
  readonly regionResolution: number;
  readonly polygons: readonly PolygonCoordinates[];
}

/**
 * Validates the parsed contents of a city file.
 *
 * @throws ZodError when the data is not a GeoJSON polygon with the expected
 * properties.
 */
export function parseCity(data: unknown): City {
  const { properties, geometry } = cityFileSchema.parse(data);
  return {
    ...properties,
    polygons: geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates,
  };
}

/**
 * Loads a city from `data/cities`.
 *
 * @param slug - File name without the extension.
 */
export async function loadCity(slug: string): Promise<City> {
  // The slug becomes part of a path, so it must not contain separators.
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error(`Invalid city name "${slug}"`);
  const url = new URL(`../../data/cities/${slug}.geojson`, import.meta.url);
  return parseCity(JSON.parse(await readFile(url, 'utf8')));
}
