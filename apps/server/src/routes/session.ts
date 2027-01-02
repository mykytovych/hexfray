import { joinSchema } from '@hexfray/shared';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../db/database.ts';
import { createPlayer, listTeams } from '../db/players.ts';
import { readSession, writeSession } from '../session.ts';

/** Adds the endpoints for choosing a team and joining the game. */
export function registerSessionRoutes(app: FastifyInstance, db: Database): void {
  app.get('/api/teams', () => listTeams(db));

  app.get('/api/session', (request, reply) => {
    return reply.header('cache-control', 'no-store').send({ player: readSession(request) ?? null });
  });

  app.post('/api/session', async (request, reply) => {
    const join = joinSchema.safeParse(request.body);
    if (!join.success) {
      return reply.code(400).send({ error: join.error.issues[0]?.message ?? 'Invalid request' });
    }
    const player = await createPlayer(db, join.data.nickname, join.data.teamId);
    if (!player) return reply.code(400).send({ error: 'Unknown team' });
    writeSession(reply, player);
    return reply.code(201).send({ player });
  });
}
