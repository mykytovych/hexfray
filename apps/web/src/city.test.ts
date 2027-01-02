import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchCity } from './city.ts';

const { signal } = new AbortController();

function stubResponse(status: number, body: unknown) {
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json(body, { status })));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchCity', () => {
  it('returns a valid city', async () => {
    const body = { slug: 'x', name: 'X', bounds: [1, 2, 3, 4], tilesPath: '/tiles/{z}/{x}/{y}' };
    stubResponse(200, body);
    await expect(fetchCity(signal)).resolves.toEqual(body);
  });

  it('rejects an error status', async () => {
    stubResponse(503, { error: 'not imported' });
    await expect(fetchCity(signal)).rejects.toThrow('Unexpected status 503');
  });

  it('rejects tiles from another origin', async () => {
    const body = { slug: 'x', name: 'X', bounds: [1, 2, 3, 4], tilesPath: 'https://evil.example' };
    stubResponse(200, body);
    await expect(fetchCity(signal)).rejects.toThrow();
  });
});
