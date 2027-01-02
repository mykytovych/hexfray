import { describe, expect, it } from 'vitest';
import { limitsFrom, loadConfig } from '../src/config.ts';
import { DEFAULT_LIMITS } from '../src/game/limits.ts';

const valid = {
  DATABASE_URL: 'postgres://user:hunter2@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'a secret that only exists in this test',
};

describe('loadConfig', () => {
  it('fills in defaults', () => {
    expect(loadConfig(valid)).toMatchObject({
      ...valid,
      SERVER_HOST: '127.0.0.1',
      SERVER_PORT: 3000,
      LOG_LEVEL: 'info',
      CITY_SLUG: 'kyiv',
    });
  });

  it('uses the standard limits unless they are changed', () => {
    expect(limitsFrom(loadConfig(valid))).toEqual(DEFAULT_LIMITS);
    const changed = loadConfig({ ...valid, LIMIT_ADDRESS_CONNECTIONS: '2000' });
    expect(limitsFrom(changed)).toEqual({ ...DEFAULT_LIMITS, addressConnections: 2000 });
  });

  it('reads a list of proxies', () => {
    expect(loadConfig(valid).TRUSTED_PROXIES).toEqual([]);
    const config = loadConfig({ ...valid, TRUSTED_PROXIES: 'loopback, 10.0.0.0/8' });
    expect(config.TRUSTED_PROXIES).toEqual(['loopback', '10.0.0.0/8']);
  });

  it('names every invalid variable', () => {
    expect(() => loadConfig({ SERVER_PORT: '99999' })).toThrow(
      /SERVER_PORT[^]*DATABASE_URL[^]*REDIS_URL/,
    );
  });

  it('does not leak connection strings in errors', () => {
    const env = { ...valid, DATABASE_URL: 'mysql://user:hunter2@localhost/db' };
    expect(() => loadConfig(env)).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('hunter2') as string }),
    );
  });
});
