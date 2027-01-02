import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { connectDependencies } from './dependencies.ts';

const config = loadConfig(process.env);

const dependencies = connectDependencies(config, (dependency, error) => {
  app.log.error({ dependency, err: error }, 'Dependency connection error');
});
const app = buildApp({
  probes: dependencies.probes,
  db: dependencies.pool,
  citySlug: config.CITY_SLUG,
  logger: { level: config.LOG_LEVEL },
});
app.addHook('onClose', () => dependencies.close());

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'Shutting down');
    void app.close();
  });
}

await app.listen({ host: config.SERVER_HOST, port: config.SERVER_PORT });
