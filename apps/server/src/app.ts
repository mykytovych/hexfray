import compress from '@fastify/compress';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { CityGrid } from './game/city-grid.ts';
import type { GameStore } from './game/game-store.ts';
import { checkReadiness, type Probes } from './readiness.ts';
import { registerCityRoutes, type CityRoutesOptions } from './routes/city.ts';
import { registerGameRoutes } from './routes/game.ts';
import { registerSessionRoutes } from './routes/session.ts';
import { registerSessions } from './session.ts';

/** Everything the HTTP application needs from the outside. */
export interface AppOptions extends CityRoutesOptions {
  readonly probes: Probes;
  readonly store: GameStore;
  /** Key that signs session cookies. */
  readonly sessionSecret: string;
  readonly logger?: FastifyServerOptions['logger'];
}

/**
 * Builds the HTTP application without opening a port, so tests can send
 * requests to it directly.
 */
export function buildApp(options: AppOptions): FastifyInstance {
  const { probes, db, citySlug, store, sessionSecret, logger = false } = options;
  const app = Fastify({ logger });

  // Liveness: only says that the process responds. It ignores dependencies on
  // purpose, because restarting the server does not repair a broken database.
  app.get('/api/health', () => ({ status: 'ok' }));

  // Readiness: tells a load balancer whether to send traffic to this instance.
  app.get('/api/ready', async (_request, reply) => {
    const readiness = await checkReadiness(probes);
    return reply.code(readiness.status === 'ready' ? 200 : 503).send(readiness);
  });

  // Plugins only affect routes that are registered after they have loaded.
  void app.register(async (scope) => {
    await scope.register(compress, {
      encodings: ['gzip'],
      customTypes: /^application\/(json|octet-stream|vnd\.mapbox-vector-tile)/,
    });
    await registerSessions(scope, sessionSecret);
    registerCityRoutes(scope, { db, citySlug });
    registerSessionRoutes(scope, db);
    registerGameRoutes(scope, { store, grid: new CityGrid(db, citySlug) });
  });

  return app;
}
