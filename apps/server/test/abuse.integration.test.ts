import type { AddressInfo } from 'node:net';
import { LIVE_PATH, PROTOCOL } from '@hexfray/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket, type ClientOptions } from 'ws';
import { buildApp } from '../src/app.ts';
import { AddressLimits } from '../src/game/address-limits.ts';
import { GameStore } from '../src/game/game-store.ts';
import type { Limits } from '../src/game/limits.ts';
import { NO_LIMITS } from './support/no-limits.ts';
import { createTestGame, type TestGame } from './support/test-game.ts';

const probe = () => Promise.resolve();
const limits: Limits = {
  ...NO_LIMITS,
  playerCaptures: { burst: 3, refillMs: 60_000 },
  addressJoins: { burst: 4, refillMs: 60_000 },
  addressConnections: 2,
};

let game: TestGame;
let app: FastifyInstance;
const sockets: WebSocket[] = [];

beforeAll(async () => {
  game = await createTestGame();
  game.createKeeper().start();
  const mirror = game.createMirror();
  app = buildApp({
    probes: { postgres: probe, redis: probe },
    db: game.db.client,
    citySlug: game.citySlug,
    store: new GameStore(game.redis, game.citySlug, { limits }),
    mirror,
    addressLimits: new AddressLimits(game.redis, game.citySlug, limits),
    sessionSecret: 'a secret that only exists in this test',
  });
  mirror.start();
  await app.listen({ port: 0, host: '127.0.0.1' });
  await vi.waitFor(async () => {
    expect(await game.store.readMeta()).toBeDefined();
  });
}, 20_000);

const connectionKeys = () => game.redis.keys(`hexfray:{${game.citySlug}}:limit:connections:*`);

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.close();
  // The next test starts without connections.
  await vi.waitFor(async () => {
    expect(await connectionKeys()).toEqual([]);
  });
});

afterAll(async () => {
  await app.close();
  await game.close();
}, 20_000);

function connect(options: ClientOptions = {}) {
  const { port } = app.server.address() as AddressInfo;
  const socket = new WebSocket(`ws://127.0.0.1:${port}${LIVE_PATH}`, PROTOCOL, options);
  sockets.push(socket);
  const connection = { socket, messages: [] as unknown[], closeCode: 0 };
  socket.on('message', (data) => connection.messages.push(JSON.parse((data as Buffer).toString())));
  socket.on('close', (code) => (connection.closeCode = code));
  return connection;
}

async function connected(options?: ClientOptions) {
  const connection = connect(options);
  await vi.waitFor(() => {
    expect(connection.messages[0]).toMatchObject({ type: 'welcome' });
  });
  return connection;
}

function join(headers: Record<string, string> = {}) {
  const payload = { nickname: 'Tester', teamId: 1 };
  return app.inject({ method: 'POST', url: '/api/session', payload, headers });
}

describe('a script', () => {
  let cookie: string;

  it('cannot create players without end, even with an invented address', async () => {
    const responses = [];
    for (let i = 0; i < 6; i++) responses.push(await join({ 'x-forwarded-for': `1.1.1.${i}` }));
    expect(responses.map((response) => response.statusCode)).toEqual([
      201, 201, 201, 201, 429, 429,
    ]);
    expect(Number(responses[4]?.headers['retry-after'])).toBeGreaterThan(50);
    cookie = `hexfray_session=${responses[0]?.cookies[0]?.value ?? ''}`;
  });

  it('cannot capture faster by sending everything at once', async () => {
    const { socket, messages } = await connected({ headers: { cookie } });
    for (let i = 0; i < 20; i++) {
      socket.send(JSON.stringify({ type: 'capture', requestId: i, cell: i }));
    }
    await vi.waitFor(() => {
      expect(messages).toHaveLength(21);
    });
    const results = messages
      .slice(1)
      .map((message) => (message as { result: { status: string } }).result.status);
    expect(results.filter((status) => status === 'captured')).toHaveLength(3);
    expect(results.filter((status) => status === 'limited')).toHaveLength(17);
  });

  it('cannot open many connections, and closing one makes room', async () => {
    const first = await connected();
    await connected();
    const refused = connect();
    await vi.waitFor(() => {
      expect(refused.closeCode).toBe(4429);
    });
    expect(refused.messages).toEqual([]);
    first.socket.close();
    await vi.waitFor(async () => {
      const [key = ''] = await connectionKeys();
      expect(await game.redis.zCard(key)).toBe(1);
    });
    await connected();
  });

  it('cannot flood the server with messages', async () => {
    const connection = await connected();
    for (let i = 0; i < 200; i++) {
      connection.socket.send(JSON.stringify({ type: 'capture', requestId: i, cell: 0 }));
    }
    await vi.waitFor(() => {
      expect(connection.closeCode).toBe(4430);
    });
    expect(connection.messages.length).toBeLessThan(70);
  });

  it('cannot send a large request', async () => {
    const payload = { nickname: 'x'.repeat(5000), teamId: 1 };
    const response = await app.inject({ method: 'POST', url: '/api/session', payload });
    expect(response.statusCode).toBe(413);
  });
});
