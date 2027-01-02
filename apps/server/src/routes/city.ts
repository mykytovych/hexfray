import { GRID_TILES, type CityInfo } from '@hexfray/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { buildGridTile, findCity } from '../db/grid-tiles.ts';

const tileParamsSchema = z
  .object({
    version: z.string(),
    z: z.coerce.number().int().min(GRID_TILES.minZoom).max(GRID_TILES.maxZoom),
    x: z.coerce.number().int().min(0),
    y: z.coerce.number().int().min(0),
  })
  // Zoom level z has 2^z tiles in each direction. PostGIS fails outside them.
  .refine(({ z, x, y }) => x < 2 ** z && y < 2 ** z, 'Tile does not exist');

/** Options for {@link registerCityRoutes}. */
export interface CityRoutesOptions {
  readonly db: Database;
  /** The city that this server plays in. */
  readonly citySlug: string;
}

/** Adds the endpoints that the map needs to show the city and its grid. */
export function registerCityRoutes(
  app: FastifyInstance,
  { db, citySlug }: CityRoutesOptions,
): void {
  app.get('/api/city', async (_request, reply) => {
    const city = await findCity(db, citySlug);
    if (!city) {
      return reply.code(503).send({ error: `City "${citySlug}" has not been imported` });
    }
    const info: CityInfo = {
      slug: city.slug,
      name: city.name,
      bounds: city.bounds,
      tilesPath: `/api/city/tiles/${city.tilesVersion}/{z}/{x}/{y}`,
    };
    // Always ask again: this response tells clients about a new tile version.
    return reply.header('cache-control', 'no-cache').send(info);
  });

  app.get('/api/city/tiles/:version/:z/:x/:y', async (request, reply) => {
    const params = tileParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: 'Invalid tile coordinates' });

    const city = await findCity(db, citySlug);
    // Serving the current grid under an old version would store wrong cell
    // numbers in caches that never ask again.
    if (city?.tilesVersion !== params.data.version) {
      return reply.code(404).send({ error: 'Unknown tile version' });
    }

    const tile = await buildGridTile(db, city.id, params.data);
    void reply.header('cache-control', 'public, max-age=31536000, immutable');
    if (tile.length === 0) return reply.code(204).send();
    return reply.type('application/vnd.mapbox-vector-tile').send(tile);
  });
}
