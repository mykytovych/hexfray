import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchReadiness } from './readiness.ts';

function stubResponse(status: number, body: unknown) {
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json(body, { status })));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchReadiness', () => {
  it('returns the body of a 503 response', async () => {
    const body = { status: 'unavailable', checks: { postgres: 'up', redis: 'down' } };
    stubResponse(503, body);
    await expect(fetchReadiness()).resolves.toEqual(body);
  });

  it('rejects other error statuses', async () => {
    stubResponse(500, {});
    await expect(fetchReadiness()).rejects.toThrow('Unexpected status 500');
  });

  it('rejects a body that does not match the schema', async () => {
    stubResponse(200, { status: 'ready' });
    await expect(fetchReadiness()).rejects.toThrow();
  });
});
