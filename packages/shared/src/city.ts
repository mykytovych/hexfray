import { z } from 'zod';

/**
 * How the grid is encoded in vector tiles. The server writes these names and
 * the client reads them.
 */
export const GRID_TILES = {
  /** One polygon per cell. The feature id is the number of the cell. */
  cellsLayer: 'cells',
  /** Outline of the city. */
  boundaryLayer: 'boundary',
  /** Below this zoom a tile holds so many cells that it gets slow and large. */
  minZoom: 10,
  /** Above this zoom the client scales up tiles of this level. */
  maxZoom: 14,
} as const;

/** Response body of `GET /api/city`. */
export const citySchema = z.object({
  slug: z.string(),
  name: z.string(),
  /** West, south, east and north in degrees. */
  bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  /** Path of the grid tiles, with `{z}`, `{x}` and `{y}` as placeholders. */
  tilesPath: z.string().startsWith('/'),
});

/** {@inheritDoc citySchema} */
export type CityInfo = z.infer<typeof citySchema>;
