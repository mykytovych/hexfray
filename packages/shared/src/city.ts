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

const bounds = z.tuple([z.number(), z.number(), z.number(), z.number()]);

/** A group of neighboring cells that clients can follow. */
export const regionSchema = z.object({
  /** H3 index of the coarser cell that contains the group. */
  id: z.string(),
  /** Number of the first cell. The others follow without gaps. */
  first: z.number().int().min(0),
  /** How many cells belong to the region. */
  count: z.number().int().min(1),
  /** West, south, east and north in degrees. */
  bounds,
});

/** Response body of `GET /api/city`. */
export const citySchema = z.object({
  slug: z.string(),
  name: z.string(),
  /** West, south, east and north in degrees. */
  bounds,
  regions: z.array(regionSchema),
  /** Path of the grid tiles, with `{z}`, `{x}` and `{y}` as placeholders. */
  tilesPath: z.string().startsWith('/'),
});

/** {@inheritDoc regionSchema} */
export type Region = z.infer<typeof regionSchema>;

/** {@inheritDoc citySchema} */
export type CityInfo = z.infer<typeof citySchema>;
