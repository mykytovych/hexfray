import { GRID_TILES, type CityInfo } from '@hexfray/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { buildGridTile } from '../db/grid-tiles.ts';
import type { CityGrid, LoadedCity } from '../game/city-grid.ts';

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
  readonly grid: CityGrid;
}

/** Adds the endpoints that the map needs to show the city and its grid. */
export function registerCityRoutes(app: FastifyInstance, { db, grid }: CityRoutesOptions): void {
  app.get('/api/city', async (request, reply) => {
    const loaded = await loadCity(request);
    if (!loaded) return reply.code(503).send({ error: 'The city is not available' });
    const { city, regions } = loaded;
    const info: CityInfo = {
      slug: city.slug,
      name: city.name,
      bounds: city.bounds,
      regions: [...regions],
      tilesPath: `/api/city/tiles/${city.tilesVersion}/{z}/{x}/{y}`,
    };
    // Always ask again: this response tells clients about a new tile version.
    return reply.header('cache-control', 'no-cache').send(info);
  });

  app.get('/api/city/tiles/:version/:z/:x/:y', async (request, reply) => {
    const params = tileParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: 'Invalid tile coordinates' });

    const loaded = await loadCity(request);
    if (!loaded) return reply.code(503).send({ error: 'The city is not available' });
    const { city } = loaded;
    // Serving the current grid under an old version would store wrong cell
    // numbers in caches that never ask again.
    if (city.tilesVersion !== params.data.version) {
      return reply.code(404).send({ error: 'Unknown tile version' });
    }

    const tile = await buildGridTile(db, city.id, params.data);
    void reply.header('cache-control', 'public, max-age=31536000, immutable');
    if (tile.length === 0) return reply.code(204).send();
    return reply.type('application/vnd.mapbox-vector-tile').send(tile);
  });

  async function loadCity(request: FastifyRequest): Promise<LoadedCity | undefined> {
    try {
      return await grid.load();
    } catch (error) {
      request.log.error({ err: error }, 'City could not be loaded');
      return undefined;
    }
  }
}
