import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { connectDependencies } from './dependencies.ts';
import { GameStore } from './game/game-store.ts';
import { MatchKeeper } from './game/match-keeper.ts';

const config = loadConfig(process.env);

const dependencies = connectDependencies(config, (dependency, error) => {
  app.log.error({ dependency, err: error }, 'Dependency connection error');
});
const store = new GameStore(dependencies.redis, config.CITY_SLUG);
const app = buildApp({
  probes: dependencies.probes,
  db: dependencies.pool,
  citySlug: config.CITY_SLUG,
  store,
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
await app.listen({ host: config.SERVER_HOST, port: config.SERVER_PORT });
