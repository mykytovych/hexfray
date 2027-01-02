import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { connectDependencies, type Dependencies } from '../src/dependencies.ts';
import { checkReadiness } from '../src/readiness.ts';

const config = loadConfig({
  DATABASE_URL: 'postgres://hexfray:hexfray@localhost:5432/hexfray',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'a secret that only exists in this test',
  ...process.env,
});

let dependencies: Dependencies | undefined;

afterEach(async () => {
  await dependencies?.close();
  dependencies = undefined;
});

describe('connectDependencies', () => {
  it('reaches PostGIS and Redis', async () => {
    const connected = connectDependencies(config, () => undefined);
    dependencies = connected;
    await vi.waitFor(
      async () => {
        expect((await checkReadiness(connected.probes)).status).toBe('ready');
      },
      // Below the test limit of 5 s, so a failure shows which check is down.
      { timeout: 4000 },
    );
  });

  it('turns off parallel query workers', async () => {
    dependencies = connectDependencies(config, () => undefined);
    const { rows } = await dependencies.pool.query('SHOW max_parallel_workers_per_gather');
    expect(rows).toEqual([{ max_parallel_workers_per_gather: '0' }]);
  });

  it('reports Redis as down when nothing listens on its port', async () => {
    const onError = vi.fn();
    const connected = connectDependencies({ ...config, REDIS_URL: 'redis://localhost:1' }, onError);
    dependencies = connected;
    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith('redis', expect.anything());
    });
    expect((await checkReadiness(connected.probes)).checks.redis).toBe('down');
  });
});
