import { joinSchema } from '@hexfray/shared';
import type { FastifyInstance } from 'fastify';
import type { AddressReader } from '../client-address.ts';
import type { Database } from '../db/database.ts';
import { createPlayer, listTeams } from '../db/players.ts';
import type { AddressLimits } from '../game/address-limits.ts';
import { readSession, writeSession } from '../session.ts';

/** Options for {@link registerSessionRoutes}. */
export interface SessionRoutesOptions {
  readonly db: Database;
  readonly addressLimits: AddressLimits;
  readonly addressOf: AddressReader;
}

/** Adds the endpoints for choosing a team and joining the game. */
export function registerSessionRoutes(
  app: FastifyInstance,
  { db, addressLimits, addressOf }: SessionRoutesOptions,
): void {
  app.get('/api/teams', () => listTeams(db));

  app.get('/api/session', (request, reply) => {
    return reply.header('cache-control', 'no-store').send({ player: readSession(request) ?? null });
  });

  app.post('/api/session', async (request, reply) => {
    const join = joinSchema.safeParse(request.body);
    if (!join.success) {
      return reply.code(400).send({ error: join.error.issues[0]?.message ?? 'Invalid request' });
    }
    // Every new player starts with a full allowance of captures. Without this
    // limit, a script would simply join again instead of waiting.
    const waitMs = await addressLimits.join(addressOf(request.raw)).catch((error: unknown) => {
      request.log.error({ err: error }, 'Join limit could not be checked');
      return undefined;
    });
    if (waitMs === undefined) {
      return reply.code(503).send({ error: 'The game is not available. Try again in a moment.' });
    }
    if (waitMs > 0) {
      const seconds = Math.ceil(waitMs / 1000);
      return reply
        .code(429)
        .header('retry-after', seconds)
        .send({ error: `Too many new players from your network. Try again in ${seconds} s.` });
    }
    const player = await createPlayer(db, join.data.nickname, join.data.teamId);
    if (!player) return reply.code(400).send({ error: 'Unknown team' });
    writeSession(reply, player);
    return reply.code(201).send({ player });
  });
}
