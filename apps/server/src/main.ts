import { buildApp } from './app.ts';
import { limitsFrom, loadConfig } from './config.ts';
import { connectDependencies } from './dependencies.ts';
import { AddressLimits } from './game/address-limits.ts';
import { CityMirror } from './game/city-mirror.ts';
import { GameStore } from './game/game-store.ts';
import { MatchKeeper } from './game/match-keeper.ts';

const config = loadConfig(process.env);

const dependencies = connectDependencies(config, (dependency, error) => {
  app.log.error({ dependency, err: error }, 'Dependency connection error');
});
const limits = limitsFrom(config);
const store = new GameStore(dependencies.redis, config.CITY_SLUG, { limits });
const mirror = new CityMirror({
  redis: dependencies.redis,
  store,
  log: {
    warn: (details, message) => {
      app.log.warn(details, message);
    },
    error: (details, message) => {
      app.log.error(details, message);
    },
  },
});
const app = buildApp({
  probes: dependencies.probes,
  db: dependencies.pool,
  citySlug: config.CITY_SLUG,
  store,
  mirror,
  addressLimits: new AddressLimits(dependencies.redis, config.CITY_SLUG, limits),
  trustedProxies: config.TRUSTED_PROXIES,
  sessionSecret: config.SESSION_SECRET,
  logger: { level: config.LOG_LEVEL },
});
const keeper = new MatchKeeper({
  databaseUrl: config.DATABASE_URL,
  citySlug: config.CITY_SLUG,
  store,
  log: app.log,
});
app.addHook('onClose', async () => {
  await mirror.stop();
  await keeper.stop();
  await dependencies.close();
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'Shutting down');
    void app.close();
  });
}

keeper.start();
mirror.start();
await app.listen({ host: config.SERVER_HOST, port: config.SERVER_PORT });
