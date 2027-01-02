import compress from '@fastify/compress';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { createCaptureCell } from './game/capture-cell.ts';
import { CityGrid } from './game/city-grid.ts';
import type { CityMirror } from './game/city-mirror.ts';
import type { GameStore } from './game/game-store.ts';
import { createAddressReader } from './client-address.ts';
import type { Database } from './db/database.ts';
import type { AddressLimits } from './game/address-limits.ts';
import { checkReadiness, type Probes } from './readiness.ts';
import { registerGateway, type GatewayOptions } from './realtime/gateway.ts';
import { registerCityRoutes } from './routes/city.ts';
import { registerSessionRoutes } from './routes/session.ts';
import { registerSessions } from './session.ts';

/** Everything the HTTP application needs from the outside. */
export interface AppOptions extends Pick<GatewayOptions, 'heartbeatMs' | 'flushMs'> {
  readonly probes: Probes;
  readonly db: Database;
  /** The city that this server plays in. */
  readonly citySlug: string;
  readonly store: GameStore;
  readonly addressLimits: AddressLimits;
  /** Reverse proxies whose `X-Forwarded-For` header is believed. */
  readonly trustedProxies?: readonly string[];
  /** Copy of the live state. The caller starts and stops it. */
  readonly mirror: CityMirror;
  /** Key that signs session cookies. */
  readonly sessionSecret: string;
  readonly logger?: FastifyServerOptions['logger'];
}

/**
 * Builds the HTTP application without opening a port, so tests can send
 * requests to it directly.
 */
export function buildApp(options: AppOptions): FastifyInstance {
  const { probes, db, citySlug, store, mirror, addressLimits, sessionSecret } = options;
  const { trustedProxies = [], logger = false } = options;
  const addressOf = createAddressReader(trustedProxies);
  const app = Fastify({
    logger,
    // Requests only contain a nickname and a team.
    bodyLimit: 4 * 1024,
    trustProxy: trustedProxies.length > 0 ? [...trustedProxies] : false,
  });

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
      customTypes: /^application\/(json|vnd\.mapbox-vector-tile)/,
    });
    await registerSessions(scope, sessionSecret);
    const grid = new CityGrid(db, citySlug);
    registerCityRoutes(scope, { db, grid });
    registerSessionRoutes(scope, { db, addressLimits, addressOf });
    registerGateway(scope, {
      ...options,
      grid,
      mirror,
      addressLimits,
      addressOf,
      captureCell: createCaptureCell(grid, store, (error) => {
        app.log.error({ err: error }, 'Capture failed');
      }),
    });
  });

  return app;
}
