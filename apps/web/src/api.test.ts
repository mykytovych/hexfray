import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchCity, join } from './api.ts';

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

describe('errors', () => {
  it('carry the explanation of the server', async () => {
    stubResponse(Response.json({ error: 'Unknown team' }, { status: 400 }));
    await expect(join('Ada', 9)).rejects.toMatchObject({ status: 400, message: 'Unknown team' });
  });

  it('also work when a proxy sends something that is not JSON', async () => {
    stubResponse(new Response('<h1>Bad Gateway</h1>', { status: 502 }));
    await expect(join('Ada', 1)).rejects.toMatchObject({ status: 502, message: 'Status 502' });
  });
});

describe('join', () => {
  it('sends the choice as JSON and returns the player', async () => {
    const player = { id: crypto.randomUUID(), nickname: 'Ada', teamId: 1 };
    const stub = stubResponse(Response.json({ player }));
    await expect(join('Ada', 1)).resolves.toEqual(player);
    expect(stub.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      body: '{"nickname":"Ada","teamId":1}',
    });
  });
});
