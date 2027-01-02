import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureCell, fetchCity, fetchOwners, join } from './api.ts';

const { signal } = new AbortController();

function stubResponse(response: Response) {
  const stub = vi.fn<typeof fetch>(() => Promise.resolve(response));
  vi.stubGlobal('fetch', stub);
  return stub;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchCity', () => {
  it('returns a valid city', async () => {
    const body = {
      slug: 'x',
      name: 'X',
      bounds: [1, 2, 3, 4],
      regions: [],
      tilesPath: '/tiles/{z}/{x}/{y}',
    };
    stubResponse(Response.json(body));
    await expect(fetchCity(signal)).resolves.toEqual(body);
  });

  it('rejects tiles from another origin', async () => {
    const body = {
      slug: 'x',
      name: 'X',
      bounds: [1, 2, 3, 4],
      regions: [],
      tilesPath: 'https://evil.example',
    };
    stubResponse(Response.json(body));
    await expect(fetchCity(signal)).rejects.toThrow();
  });
});

describe('fetchOwners', () => {
  it('returns one byte per cell', async () => {
    stubResponse(new Response(new Uint8Array([0, 3, 1])));
    await expect(fetchOwners(signal)).resolves.toEqual(new Uint8Array([0, 3, 1]));
  });
});

describe('errors', () => {
  it('carry the explanation of the server', async () => {
    stubResponse(Response.json({ error: 'Unknown team' }, { status: 400 }));
    await expect(join('Ada', 9)).rejects.toMatchObject({ status: 400, message: 'Unknown team' });
  });

  it('also work when a proxy sends something that is not JSON', async () => {
    stubResponse(new Response('<h1>Bad Gateway</h1>', { status: 502 }));
    await expect(captureCell(1)).rejects.toMatchObject({ status: 502, message: 'Status 502' });
  });
});

describe('captureCell', () => {
  it('sends the cell as JSON and returns the result', async () => {
    const stub = stubResponse(Response.json({ status: 'captured', seq: 5 }));
    await expect(captureCell(42)).resolves.toEqual({ status: 'captured', seq: 5 });
    expect(stub.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', body: '{"cell":42}' });
  });
});
