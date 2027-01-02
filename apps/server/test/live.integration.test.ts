import type { AddressInfo } from 'node:net';
import { randomInt } from 'node:crypto';
import {
  citySchema,
  PROTOCOL,
  serverMessageSchema,
  type CaptureResult,
  type Region,
  type ServerMessage,
} from '@hexfray/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, type ClientOptions } from 'ws';
import { buildApp } from '../src/app.ts';
import { AddressLimits } from '../src/game/address-limits.ts';
import { GameStore } from '../src/game/game-store.ts';
import { NO_LIMITS } from './support/no-limits.ts';
import { createTestGame, type TestGame } from './support/test-game.ts';

const probe = () => Promise.resolve();

let game: TestGame;
let servers: FastifyInstance[] = [];
let regions: Region[];
const clients: TestClient[] = [];

async function startServer(heartbeatMs = 60_000, checkMs?: number): Promise<FastifyInstance> {
  const mirror = game.createMirror(checkMs);
  const app = buildApp({
    probes: { postgres: probe, redis: probe },
    db: game.db.client,
    citySlug: game.citySlug,
    store: game.store,
    mirror,
    addressLimits: new AddressLimits(game.redis, game.citySlug, NO_LIMITS),
    sessionSecret: 'a secret that only exists in this test',
    heartbeatMs,
    flushMs: 5,
  });
  mirror.start();
  await app.listen({ port: 0, host: '127.0.0.1' });
  servers.push(app);
  return app;
}

function addressOf(app: FastifyInstance): string {
  return `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}

async function join(app: FastifyInstance, teamId: number): Promise<string> {
  const payload = { nickname: 'Tester', teamId };
  const response = await app.inject({ method: 'POST', url: '/api/session', payload });
  return `hexfray_session=${response.cookies[0]?.value ?? ''}`;
}

/** Follows the protocol like the real client, but never reconnects itself. */
class TestClient {
  readonly socket: WebSocket;
  readonly messages: ServerMessage[] = [];
  readonly owners = new Map<number, number>();
  readonly known = new Map<string, number>();
  epoch: string | null = null;
  gaps = 0;
  closeCode: number | undefined;
  #requestId = 0;

  constructor(app: FastifyInstance, options: ClientOptions = {}, protocol = PROTOCOL) {
    this.socket = new WebSocket(`ws://${addressOf(app)}/api/live`, protocol, options);
    this.socket.on('error', () => undefined);
    this.socket.on('close', (code) => (this.closeCode = code));
    this.socket.on('message', (data) => {
      this.#receive(serverMessageSchema.parse(JSON.parse((data as Buffer).toString())));
    });
    clients.push(this);
  }

  async open(): Promise<this> {
    await vi.waitFor(() => {
      expect(this.messages.some((message) => message.type === 'welcome')).toBe(true);
    });
    return this;
  }

  subscribe(ids = regions.map((region) => region.id)): void {
    const wanted = ids.map((id) => [id, this.known.get(id) ?? null]);
    this.socket.send(JSON.stringify({ type: 'subscribe', epoch: this.epoch, regions: wanted }));
  }

  async capture(cell: number): Promise<CaptureResult> {
    const requestId = this.#requestId++;
    this.socket.send(JSON.stringify({ type: 'capture', requestId, cell }));
    return vi.waitFor(
      () => {
        for (const message of this.messages) {
          if (message.type === 'captureResult' && message.requestId === requestId) {
            return message.result;
          }
        }
        throw new Error('No answer yet');
      },
      { interval: 2, timeout: 3000 },
    );
  }

  #receive(message: ServerMessage): void {
    this.messages.push(message);
    if (message.type === 'snapshot') {
      if (message.epoch !== this.epoch) this.known.clear();
      this.epoch = message.epoch;
      for (const { id, seq, owners } of message.regions) {
        const first = regions.find((region) => region.id === id)?.first ?? 0;
        Buffer.from(owners, 'base64').forEach((team, i) => this.owners.set(first + i, team));
        this.known.set(id, seq);
      }
    } else if (message.type === 'delta') {
      const known = this.known.get(message.region) ?? 0;
      if (message.from > known) this.gaps++;
      if (message.to <= known) return;
      for (const [cell, team] of message.changes) this.owners.set(cell, team);
      this.known.set(message.region, message.to);
    }
  }
}

beforeAll(async () => {
  game = await createTestGame();
  game.createKeeper().start();
  await vi.waitFor(async () => {
    expect(await game.store.readMeta()).toBeDefined();
  });
}, 20_000);

beforeEach(async () => {
  const [first] = [await startServer(), await startServer()];
  regions = citySchema.parse((await first.inject('/api/city')).json()).regions;
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.socket.terminate();
  await Promise.all(servers.splice(0).map((app) => app.close()));
  servers = [];
});

afterAll(async () => {
  await game.close();
}, 20_000);

function server(index: 0 | 1): FastifyInstance {
  const app = servers[index];
  if (!app) throw new Error('The server was not started');
  return app;
}

/** Returns a cell that the team does not hold yet. */
async function freeCell(teamId: number, region = regions[0]): Promise<number> {
  const owners = (await game.store.readCity())?.owners;
  const { first, count } = region ?? { first: 0, count: 0 };
  for (let cell = first; cell < first + count; cell++) if (owners?.[cell] !== teamId) return cell;
  throw new Error('The team holds the whole region');
}

describe('live updates', () => {
  it('reach clients of another server', async () => {
    const player = new TestClient(server(0), { headers: { cookie: await join(server(0), 1) } });
    const watcher = await new TestClient(server(1)).open();
    await player.open();
    watcher.subscribe();
    await vi.waitFor(() => {
      expect(watcher.known.size).toBe(regions.length);
    });

    const cell = await freeCell(1);
    await expect(player.capture(cell)).resolves.toMatchObject({ status: 'captured' });
    await vi.waitFor(() => {
      expect(watcher.owners.get(cell)).toBe(1);
    });
  });

  it('only contain the regions that a client follows', async () => {
    const [followed, other] = regions;
    if (!followed || !other) throw new Error('The test city needs two regions');
    const watcher = await new TestClient(server(0)).open();
    watcher.subscribe([followed.id]);
    const player = await game.createPlayer(2);
    await game.store.capture(await freeCell(2, other), other.id, player, 'test');
    const cell = await freeCell(2, followed);
    await game.store.capture(cell, followed.id, player, 'test');

    await vi.waitFor(() => {
      expect(watcher.owners.get(cell)).toBe(2);
    });
    expect([...watcher.known.keys()]).toEqual([followed.id]);
  });

  it('continue after a reconnect without repeating what the client knows', async () => {
    const before = await new TestClient(server(0)).open();
    before.subscribe();
    await vi.waitFor(() => {
      expect(before.known.size).toBe(regions.length);
    });
    before.socket.terminate();

    const [missed] = regions;
    if (!missed) throw new Error('The test city has no regions');
    const cell = await freeCell(3, missed);
    await game.store.capture(cell, missed.id, await game.createPlayer(3), 'test');

    // On another server, as it happens behind a load balancer.
    const after = new TestClient(server(1));
    after.epoch = before.epoch;
    for (const [id, seq] of before.known) after.known.set(id, seq);
    await after.open();
    await vi.waitFor(async () => {
      // The second server has to know about the capture before we ask it.
      expect((await game.store.readMeta())?.seq).toBeGreaterThan(0);
    });
    after.subscribe();
    await vi.waitFor(() => {
      expect(after.owners.get(cell)).toBe(3);
    });
    const sent = after.messages.flatMap((message) =>
      message.type === 'snapshot'
        ? message.regions.map((region) => region.id)
        : message.type === 'delta'
          ? [message.region]
          : [],
    );
    expect(sent).toEqual([missed.id]);
  });

  it('bring every client to the same state while two servers are busy', async () => {
    const watchers = await Promise.all(
      [server(0), server(0), server(1), server(1)].map((app) => new TestClient(app).open()),
    );
    for (const watcher of watchers) watcher.subscribe();
    const players = await Promise.all([1, 2, 3, 4].map((team) => game.createPlayer(team)));
    const regionOf = (cell: number) =>
      regions.find(({ first, count }) => cell >= first && cell < first + count)?.id ?? '';

    await Promise.all(
      players.map(async (player) => {
        for (let i = 0; i < 300; i++) {
          const cell = randomInt(game.cellCount);
          await game.store.capture(cell, regionOf(cell), player, 'test');
        }
      }),
    );

    await vi.waitFor(async () => {
      const expected = [...((await game.store.readCity())?.owners ?? [])];
      for (const { owners } of watchers) {
        expect(expected.map((_team, cell) => owners.get(cell))).toEqual(expected);
      }
    });
    expect(watchers.map((watcher) => watcher.gaps)).toEqual([0, 0, 0, 0]);
  }, 15_000);

  it('show a new match', async () => {
    const watcher = await new TestClient(server(0)).open();
    watcher.subscribe();
    await vi.waitFor(() => {
      expect(watcher.known.size).toBe(regions.length);
    });
    const meta = await game.store.readMeta();
    if (!meta) throw new Error('There is no state');
    await game.store.capture(0, regions[0]?.id ?? '', await game.createPlayer(1), 'test');
    // Forces a rebuild, which is also what a new match does.
    await game.redis.del(await game.keys());
    await vi.waitFor(
      () => {
        expect(watcher.epoch).not.toBe(meta.epoch);
        expect(watcher.epoch).not.toBeNull();
      },
      { timeout: 4000 },
    );
  });
});

describe('lost messages', () => {
  /** Captures without telling the servers, as if Redis had dropped the message. */
  async function captureSilently(cell: number, region: string, teamId: number) {
    const silent = Object.assign(new GameStore(game.redis, game.citySlug, { limits: NO_LIMITS }), {
      channel: 'nobody',
    });
    await silent.capture(cell, region, await game.createPlayer(teamId), 'test');
  }

  it('are noticed with the next capture', async () => {
    const [region] = regions;
    if (!region) throw new Error('The test city has no regions');
    const watcher = await new TestClient(server(0)).open();
    watcher.subscribe();
    await vi.waitFor(() => {
      expect(watcher.known.size).toBe(regions.length);
    });
    const lost = await freeCell(4, region);
    await captureSilently(lost, region.id, 4);
    const next = await freeCell(4, region);
    await game.store.capture(next, region.id, await game.createPlayer(4), 'test');
    await vi.waitFor(() => {
      expect([watcher.owners.get(lost), watcher.owners.get(next)]).toEqual([4, 4]);
    });
  });

  it('are noticed even if nothing follows', async () => {
    const [region] = regions;
    if (!region) throw new Error('The test city has no regions');
    const watcher = await new TestClient(await startServer(60_000, 50)).open();
    watcher.subscribe();
    await vi.waitFor(() => {
      expect(watcher.known.size).toBe(regions.length);
    });
    const lost = await freeCell(1, region);
    await captureSilently(lost, region.id, 1);
    await vi.waitFor(() => {
      expect(watcher.owners.get(lost)).toBe(1);
    });
  });
});

describe('connections', () => {
  it('cannot capture without a session', async () => {
    const visitor = await new TestClient(server(0)).open();
    await expect(visitor.capture(0)).resolves.toEqual({
      status: 'rejected',
      reason: 'not_joined',
    });
  });

  it('cannot capture cells outside the city', async () => {
    const headers = { cookie: await join(server(0), 1) };
    const player = await new TestClient(server(0), { headers }).open();
    await expect(player.capture(game.cellCount)).resolves.toMatchObject({
      reason: 'unknown_cell',
    });
  });

  it.each([
    ['text that is not JSON', 'hello', 4400],
    ['an unknown message', '{"type":"cheat"}', 4400],
    ['binary data', Buffer.from('{}'), 4400],
    ['a message that is too large', 'x'.repeat(20_000), 1009],
  ])('are closed after %s', async (_case, data, code) => {
    const client = await new TestClient(server(0)).open();
    client.socket.send(data);
    await vi.waitFor(() => {
      expect(client.closeCode).toBe(code);
    });
  });

  it('are closed with a reason when the version is not supported', async () => {
    const client = new TestClient(server(0), {}, 'hexfray.v0');
    await vi.waitFor(() => {
      expect(client.closeCode).toBe(4406);
    });
  });

  it.each([
    ['another website', '/api/live', { origin: 'https://evil.example' }, 403],
    ['a broken origin', '/api/live', { origin: 'null' }, 403],
    ['another path', '/api/other', {}, 404],
  ])('from %s are refused', async (_case, path, options, status) => {
    const socket = new WebSocket(`ws://${addressOf(server(0))}${path}`, PROTOCOL, options);
    const error = await new Promise<Error>((resolve) => socket.on('error', resolve));
    expect(error.message).toContain(`${status}`);
  });

  it('from the own website are accepted', async () => {
    await new TestClient(server(0), { origin: `http://${addressOf(server(0))}` }).open();
  });

  it('are ended when the client stops answering', async () => {
    const app = await startServer(50);
    const dead = await new TestClient(app, { autoPong: false }).open();
    const living = await new TestClient(app).open();
    await vi.waitFor(() => {
      expect(dead.closeCode).toBe(1006);
    });
    expect(living.closeCode).toBeUndefined();
    // Sent in the same round, so it may still be on its way.
    await vi.waitFor(() => {
      expect(living.messages.some((message) => message.type === 'heartbeat')).toBe(true);
    });
  });

  it('are told about a restart', async () => {
    const client = await new TestClient(server(0)).open();
    await server(0).close();
    await vi.waitFor(() => {
      expect(client.closeCode).toBe(1012);
    });
  });
});
