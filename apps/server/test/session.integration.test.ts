import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.ts';
import { AddressLimits } from '../src/game/address-limits.ts';
import { NO_LIMITS } from './support/no-limits.ts';
import { createTestGame, type TestGame } from './support/test-game.ts';

let game: TestGame;
let app: FastifyInstance;

const probe = () => Promise.resolve();

beforeAll(async () => {
  game = await createTestGame();
  app = buildApp({
    probes: { postgres: probe, redis: probe },
    db: game.db.client,
    citySlug: game.citySlug,
    store: game.store,
    addressLimits: new AddressLimits(game.redis, game.citySlug, NO_LIMITS),
    mirror: game.createMirror(),
    sessionSecret: 'a secret that only exists in this test',
  });
}, 20_000);

afterAll(async () => {
  await app.close();
  await game.close();
}, 20_000);

function join(nickname: string, teamId: number) {
  return app.inject({ method: 'POST', url: '/api/session', payload: { nickname, teamId } });
}

function cookieOf(response: LightMyRequestResponse): string {
  const [cookie] = response.cookies;
  if (!cookie) throw new Error('The response sets no cookie');
  return `${cookie.name}=${cookie.value}`;
}

describe('sessions', () => {
  it('remember the player in a cookie that scripts cannot read', async () => {
    const response = await join('  Ada ', 2);
    expect(response.statusCode).toBe(201);
    expect(response.cookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });

    const headers = { cookie: cookieOf(response) };
    const session = await app.inject({ url: '/api/session', headers });
    expect(session.json()).toMatchObject({ player: { nickname: 'Ada', teamId: 2 } });
  });

  it('are empty for a new visitor', async () => {
    expect((await app.inject('/api/session')).json()).toEqual({ player: null });
  });

  it('ignore a cookie whose content was changed', async () => {
    const [name, value = ''] = cookieOf(await join('Ada', 1)).split('=');
    const [content = '', signature = ''] = decodeURIComponent(value).split('.');
    const changed = Buffer.from(content, 'base64url')
      .toString()
      .replace('"teamId":1', '"teamId":2');
    const forged = encodeURIComponent(`${Buffer.from(changed).toString('base64url')}.${signature}`);
    const headers = { cookie: `${name ?? ''}=${forged}` };
    expect((await app.inject({ url: '/api/session', headers })).json()).toEqual({ player: null });
  });

  it('end after 30 days, even if the client keeps the cookie', async () => {
    const headers = { cookie: cookieOf(await join('Ada', 1)) };
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 31 * 24 * 60 * 60 * 1000 });
    try {
      const session = await app.inject({ url: '/api/session', headers });
      expect(session.json()).toEqual({ player: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it('reject an unknown team and a bad nickname', async () => {
    expect((await join('Ada', 99)).statusCode).toBe(400);
    expect((await join('<script>', 1)).statusCode).toBe(400);
  });
});
