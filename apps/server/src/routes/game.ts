import { captureSchema, type CaptureResult } from '@hexfray/shared';
import type { FastifyInstance } from 'fastify';
import type { CityGrid } from '../game/city-grid.ts';
import type { GameStore } from '../game/game-store.ts';
import { readSession } from '../session.ts';

/** Options for {@link registerGameRoutes}. */
export interface GameRoutesOptions {
  readonly store: GameStore;
  readonly grid: CityGrid;
}

/**
 * Adds the endpoints for reading the map and capturing cells.
 *
 * They are a first step: milestone 5 replaces them with WebSocket messages
 * that use the same store.
 */
export function registerGameRoutes(app: FastifyInstance, { store, grid }: GameRoutesOptions): void {
  app.get('/api/owners', async (_request, reply) => {
    const owners = (await store.readCity())?.owners;
    void reply.header('cache-control', 'no-store');
    if (!owners) return reply.code(503).send({ error: 'The game is not ready' });
    return reply.type('application/octet-stream').send(owners);
  });

  app.post('/api/captures', async (request, reply) => {
    const player = readSession(request);
    if (!player) return reply.code(401).send({ error: 'Join the game first' });
    const body = captureSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid cell' });

    return reply.send(await capture(body.data.cell, player));
  });

  async function capture(
    cell: number,
    player: { id: string; teamId: number },
  ): Promise<CaptureResult> {
    try {
      const region = (await grid.load()).regionOf(cell);
      if (!region) return { status: 'rejected', reason: 'unknown_cell' };
      return await store.capture(cell, region.id, player);
    } catch (error) {
      app.log.error({ err: error }, 'Capture failed');
      return { status: 'rejected', reason: 'unavailable' };
    }
  }
}
