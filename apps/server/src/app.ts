import compress from '@fastify/compress';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { checkReadiness, type Probes } from './readiness.ts';
import { registerCityRoutes, type CityRoutesOptions } from './routes/city.ts';

/** Everything the HTTP application needs from the outside. */
export interface AppOptions extends CityRoutesOptions {
  readonly probes: Probes;
  readonly logger?: FastifyServerOptions['logger'];
}

/**
 * Builds the HTTP application without opening a port, so tests can send
 * requests to it directly.
 */
export function buildApp({ probes, db, citySlug, logger = false }: AppOptions): FastifyInstance {
  const app = Fastify({ logger });

  // Liveness: only says that the process responds. It ignores dependencies on
  // purpose, because restarting the server does not repair a broken database.
  app.get('/api/health', () => ({ status: 'ok' }));

  // Readiness: tells a load balancer whether to send traffic to this instance.
  app.get('/api/ready', async (_request, reply) => {
    const readiness = await checkReadiness(probes);
    return reply.code(readiness.status === 'ready' ? 200 : 503).send(readiness);
  });

  // Only routes that are registered after the plugin has loaded get compressed.
  void app.register(async (scope) => {
    await scope.register(compress, {
      encodings: ['gzip'],
      customTypes: /^application\/(json|vnd\.mapbox-vector-tile)/,
    });
    registerCityRoutes(scope, { db, citySlug });
  });

  return app;
}
