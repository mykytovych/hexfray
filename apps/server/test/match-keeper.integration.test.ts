import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readLastSeq, saveCaptures } from '../src/db/captures.ts';
import { startNewMatch } from '../src/db/matches.ts';
import { createTestGame, type TestGame } from './support/test-game.ts';

let game: TestGame;

beforeEach(async () => {
  game = await createTestGame();
}, 20_000);

afterEach(async () => {
  await game.close();
}, 20_000);

/** Waits until every accepted capture is stored in PostgreSQL. */
async function waitUntilSaved(): Promise<void> {
  await vi.waitFor(
    async () => {
      const meta = await game.store.readMeta();
      expect(meta).toBeDefined();
      expect(await game.store.readEvents(1)).toEqual([]);
      expect(await readLastSeq(game.db.client, meta?.matchId ?? 0)).toBe(meta?.seq);
    },
    { timeout: 4000, interval: 20 },
  );
}

async function readState() {
  const [city, scores, meta] = await Promise.all([
    game.store.readCity(),
    game.store.readScores(),
    game.store.readMeta(),
  ]);
  return { owners: city?.owners.toString('hex'), ...scores, meta };
}

/** Lets two teams capture some cells, including a few from each other. */
async function play(): Promise<void> {
  const [ada, cleo] = await Promise.all([game.createPlayer(1), game.createPlayer(2)]);
  for (let cell = 0; cell < 20; cell++) await game.store.capture(cell, 'r1', ada, 'test');
  for (let cell = 10; cell < 25; cell++) await game.store.capture(cell, 'r1', cleo, 'test');
}

describe('MatchKeeper', () => {
  it('starts a match and stores every capture in order', async () => {
    game.createKeeper().start();
    await waitUntilSaved();
    await play();
    await waitUntilSaved();

    const { rows } = await game.db.client.query<{ seq: string; previous: number | null }>(
      'SELECT seq, previous_team_id AS previous FROM captures ORDER BY seq',
    );
    expect(rows.map((row) => Number(row.seq))).toEqual(Array.from({ length: 35 }, (_, i) => i + 1));
    expect(rows.filter((row) => row.previous === 1)).toHaveLength(10);
  });

  it('restores owners and scores after Redis lost everything', async () => {
    game.createKeeper().start();
    await waitUntilSaved();
    await play();
    await waitUntilSaved();
    const before = await readState();

    await game.redis.del(await game.keys());
    await waitUntilSaved();
    const after = await readState();

    expect(after).toEqual({
      ...before,
      meta: { ...before.meta, epoch: after.meta?.epoch },
    });
    expect(after.meta?.epoch).not.toBe(before.meta?.epoch);
  });

  it('does not store captures twice when it stopped before deleting them', async () => {
    const first = game.createKeeper();
    first.start();
    await waitUntilSaved();
    await first.stop();
    await play();
    const before = await game.store.readMeta();
    const events = await game.store.readEvents(1000);
    await saveCaptures(game.db.client, game.cityId, before?.matchId ?? 0, events.slice(0, 20));

    game.createKeeper().start();
    await waitUntilSaved();
    // The same epoch proves that this was not mistaken for a broken state.
    expect(await game.store.readMeta()).toEqual(before);
  });

  it('repairs Redis when a crash gave old numbers to new captures', async () => {
    const warn = vi.fn();
    const first = game.createKeeper();
    first.start();
    await waitUntilSaved();
    const ada = await game.createPlayer(1);
    await game.store.capture(0, 'r1', ada, 'test');
    await waitUntilSaved();

    // Redis comes back with an older copy of its data, as it can after a crash.
    const copies = (await game.keys()).map((key) => ({ key, copy: `${key}:copy` }));
    for (const { key, copy } of copies) await game.redis.copy(key, copy);
    await game.store.capture(1, 'r1', ada, 'test');
    await game.store.capture(2, 'r1', ada, 'test');
    await waitUntilSaved();
    await first.stop();
    for (const { key, copy } of copies) await game.redis.rename(copy, key);
    // Number 2 now exists twice: cell 1 in PostgreSQL and cell 5 in Redis.
    await expect(game.store.capture(5, 'r1', ada, 'test')).resolves.toMatchObject({ seq: 2 });

    game.createKeeper({ warn }).start();
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'Redis contradicts the stored history' }),
        expect.anything(),
      );
    });
    await waitUntilSaved();
    const owners = (await game.store.readCity())?.owners;
    expect([...(owners?.subarray(0, 6) ?? [])]).toEqual([1, 1, 1, 0, 0, 0]);
  });

  it('lets another server take over', async () => {
    const first = game.createKeeper();
    const second = game.createKeeper();
    first.start();
    await waitUntilSaved();
    second.start();
    const { epoch } = (await game.store.readMeta()) ?? {};
    await first.stop();

    await play();
    await waitUntilSaved();
    expect((await game.store.readMeta())?.epoch).toBe(epoch);
  });

  it('empties the map for a new match and keeps the history of the old one', async () => {
    game.createKeeper().start();
    await waitUntilSaved();
    const oldMatch = (await game.store.readMeta())?.matchId ?? 0;
    await play();
    const newMatch = await startNewMatch(game.db.client, game.cityId);

    await vi.waitFor(
      async () => {
        expect(await game.store.readMeta()).toMatchObject({ matchId: newMatch, seq: 0 });
      },
      { timeout: 4000 },
    );
    expect((await game.store.readCity())?.owners.equals(Buffer.alloc(game.cellCount))).toBe(true);
    expect(await game.store.readScores()).toEqual({ teams: new Map(), players: new Map() });
    expect(await readLastSeq(game.db.client, oldMatch)).toBe(35);
  });
});
