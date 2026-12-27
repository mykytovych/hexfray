import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { checkReadiness, type Probes } from './readiness.ts';

/** Everything the HTTP application needs from the outside. */
export interface AppOptions {
  readonly probes: Probes;
  readonly logger?: FastifyServerOptions['logger'];
}

/**
 * Builds the HTTP application without opening a port, so tests can send
 * requests to it directly.
 */
export function buildApp({ probes, logger = false }: AppOptions): FastifyInstance {
  const app = Fastify({ logger });

  // Liveness: only says that the process responds. It ignores dependencies on
  // purpose, because restarting the server does not repair a broken database.
  app.get('/api/health', () => ({ status: 'ok' }));

  // Readiness: tells a load balancer whether to send traffic to this instance.
  app.get('/api/ready', async (_request, reply) => {
    const readiness = await checkReadiness(probes);
    return reply.code(readiness.status === 'ready' ? 200 : 503).send(readiness);
  });

  return app;
}
