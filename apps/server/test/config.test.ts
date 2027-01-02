import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

const valid = {
  DATABASE_URL: 'postgres://user:hunter2@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  SESSION_SECRET: 'a secret that only exists in this test',
};

describe('loadConfig', () => {
  it('fills in defaults', () => {
    expect(loadConfig(valid)).toEqual({
      ...valid,
      SERVER_HOST: '127.0.0.1',
      SERVER_PORT: 3000,
      LOG_LEVEL: 'info',
      CITY_SLUG: 'kyiv',
    });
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
