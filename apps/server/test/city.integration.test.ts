import { gunzipSync } from 'node:zlib';
import { citySchema, GRID_TILES } from '@hexfray/shared';
import { VectorTile } from '@mapbox/vector-tile';
import type { FastifyInstance } from 'fastify';
import { PbfReader } from 'pbf';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { importCity } from '../src/db/import-city.ts';
import { AddressLimits } from '../src/game/address-limits.ts';
import { CityMirror } from '../src/game/city-mirror.ts';
import { GameStore } from '../src/game/game-store.ts';
import { createRedisClient } from '../src/game/redis.ts';
import { square, testCity } from './support/test-city.ts';
import { createTestDatabase, type TestDatabase } from './support/test-database.ts';

let db: TestDatabase;
let app: FastifyInstance;

const probe = () => Promise.resolve();
// The city endpoints do not use the game, and the client never connects.
const redis = createRedisClient('redis://localhost');
const store = new GameStore(redis, 'test');
const unused = {
  store,
  mirror: new CityMirror({ redis, store, log: console }),
  addressLimits: new AddressLimits(redis, 'test'),
  sessionSecret: 'a secret that only exists in this test',
};

/** The tile that contains the middle of the test city. */
function tileAt(z: number): { z: number; x: number; y: number } {
  const latitude = (50.455 * Math.PI) / 180;
  return {
    z,
    x: Math.floor(((30.51 + 180) / 360) * 2 ** z),
    y: Math.floor(((1 - Math.asinh(Math.tan(latitude)) / Math.PI) / 2) * 2 ** z),
  };
}

async function tileUrl({ z, x, y }: { z: number; x: number; y: number }): Promise<string> {
  const { tilesPath } = citySchema.parse((await app.inject('/api/city')).json());
  return tilesPath.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
}

function createApp(citySlug = 'test'): FastifyInstance {
  return buildApp({
    ...unused,
    probes: { postgres: probe, redis: probe },
    db: db.client,
    citySlug,
  });
}

beforeAll(async () => {
  db = await createTestDatabase();
  await importCity(db.client, testCity());
  app = createApp();
}, 20_000);

afterAll(async () => {
  await app.close();
  await db.drop();
});

describe('GET /api/city', () => {
  it('describes the city', async () => {
    const response = await app.inject('/api/city');
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-cache');
    expect(citySchema.parse(response.json())).toMatchObject({
      name: 'Test',
      bounds: [30.5, 50.45, 30.52, 50.46],
    });
  });

  it('returns 503 when the city was not imported', async () => {
    const other = createApp('atlantis');
    expect((await other.inject('/api/city')).statusCode).toBe(503);
  });
});

describe('GET /api/city/tiles', () => {
  it('contains every cell with its number, and the outline', async () => {
    const response = await app.inject(await tileUrl(tileAt(GRID_TILES.minZoom)));
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('application/vnd.mapbox-vector-tile');
    expect(response.headers['cache-control']).toContain('immutable');

    const tile = new VectorTile(new PbfReader(response.rawPayload));
    const cells = tile.layers[GRID_TILES.cellsLayer];
    const ids = Array.from({ length: cells?.length ?? 0 }, (_, i) => cells?.feature(i).id);
    const { rows } = await db.client.query<{ ordinal: number }>('SELECT ordinal FROM cells');
    expect(new Set(ids)).toEqual(new Set(rows.map((row) => row.ordinal)));
    expect(tile.layers[GRID_TILES.boundaryLayer]?.length).toBe(1);
  });

  it('is compressed when the client supports it', async () => {
    const url = await tileUrl(tileAt(12));
    const plain = await app.inject(url);
    const compressed = await app.inject({ url, headers: { 'accept-encoding': 'gzip' } });
    expect(compressed.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(compressed.rawPayload).equals(plain.rawPayload)).toBe(true);
  });

  it('returns 204 away from the city', async () => {
    expect((await app.inject(await tileUrl({ z: 10, x: 0, y: 0 }))).statusCode).toBe(204);
  });

  it.each([
    { z: 9, x: 0, y: 0 },
    { z: 15, x: 0, y: 0 },
    { z: 10, x: 1024, y: 0 },
    { z: 10, x: 0, y: -1 },
    { z: 10, x: 0.5, y: 0 },
  ])('returns 400 for a tile that does not exist: $z/$x/$y', async (tile) => {
    expect((await app.inject(await tileUrl(tile))).statusCode).toBe(400);
  });

  it('changes the version and refuses the old one after a new import', async () => {
    const oldUrl = await tileUrl(tileAt(10));
    await importCity(db.client, testCity({ polygons: [[square(30.5, 50.45, 0.01, 0.01)]] }));
    // Servers load the city once, so the new grid needs a restart.
    await app.close();
    app = createApp();
    const newUrl = await tileUrl(tileAt(10));
    expect(newUrl).not.toBe(oldUrl);
    expect((await app.inject(oldUrl)).statusCode).toBe(404);
    expect((await app.inject(newUrl)).statusCode).toBe(200);
  });
});
