import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { readCurrentCells, readLastSeq, saveCaptures } from '../db/captures.ts';
import { findCity } from '../db/grid-tiles.ts';
import { ensureActiveMatch } from '../db/matches.ts';
import type { GameStore } from './game-store.ts';

/** What {@link MatchKeeper} reports while it works. */
export interface KeeperLog {
  info(details: object, message: string): void;
  warn(details: object, message: string): void;
  error(details: object, message: string): void;
}

/** Options for {@link MatchKeeper}. */
export interface MatchKeeperOptions {
  readonly databaseUrl: string;
  readonly citySlug: string;
  readonly store: GameStore;
  readonly log: KeeperLog;
  /** Pause between two rounds when there is nothing to save. */
  readonly idleMs?: number;
  /** Pause before trying again after an error, or while another server leads. */
  readonly retryMs?: number;
  /** Most captures to store with one statement. */
  readonly batchSize?: number;
}

/**
 * Moves captures from Redis to PostgreSQL and rebuilds Redis when needed.
 *
 * Every server runs a keeper, but only one of them works at a time: the one
 * that holds an advisory lock in PostgreSQL. A single writer stores captures
 * in order, so the history never has gaps, and it cannot save and rebuild at
 * the same moment. When its connection ends, PostgreSQL releases the lock and
 * another server takes over.
 */
export class MatchKeeper {
  readonly #options: Required<MatchKeeperOptions>;
  readonly #stopping = new AbortController();
  #running: Promise<void> | undefined;

  constructor(options: MatchKeeperOptions) {
    this.#options = { idleMs: 200, retryMs: 1000, batchSize: 1000, ...options };
  }

  /** Starts working in the background. */
  start(): void {
    this.#running ??= this.#run();
  }

  /** Finishes the current round and releases the lock. */
  async stop(): Promise<void> {
    this.#stopping.abort();
    await this.#running;
  }

  async #run(): Promise<void> {
    while (!this.#stopping.signal.aborted) {
      try {
        await this.#lead();
      } catch (error) {
        this.#options.log.error({ err: error }, 'Match keeper failed and will try again');
      }
      await this.#pause(this.#options.retryMs);
    }
  }

  async #lead(): Promise<void> {
    // Its own connection, because the lock belongs to the connection and all
    // writes have to fail once the lock is gone.
    const client = new pg.Client({
      connectionString: this.#options.databaseUrl,
      connectionTimeoutMillis: 2000,
      keepAlive: true,
      // A connection that hangs forever would keep the other servers waiting.
      query_timeout: 30_000,
    });
    // Queries report the same problem. Without a listener it would end the process.
    client.on('error', () => undefined);
    try {
      await client.connect();
      const lock = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock(hashtext('hexfray-keeper'), hashtext($1)) AS locked",
        [this.#options.citySlug],
      );
      if (!lock.rows[0]?.locked) return;

      while (!this.#stopping.signal.aborted) {
        const busy = await this.#round(client);
        if (!busy) await this.#pause(this.#options.idleMs);
      }
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  /** Returns whether there may be more to do right away. */
  async #round(client: pg.Client): Promise<boolean> {
    const { store, citySlug, batchSize, log } = this.#options;
    const city = await findCity(client, citySlug);
    if (!city) throw new Error(`City "${citySlug}" has not been imported`);

    const matchId = await ensureActiveMatch(client, city.id);
    const meta = await store.readMeta();
    const matchEnded = meta !== undefined && meta.matchId !== matchId;
    // Stops captures, so that the rest of the old match can be saved.
    if (matchEnded) await store.close();

    // A missing state can still have unsaved captures, if the last keeper
    // stopped between closing a match and starting the next.
    const unsavedMatchId = meta?.matchId;
    let events = await store.readEvents(batchSize);
    let reason = meta ? (matchEnded ? 'new match' : undefined) : 'no state in Redis';

    do {
      const first = events[0];
      if (!first) break;
      const target = unsavedMatchId ?? first.matchId;
      if ((await saveCaptures(client, city.id, target, events)) === 'diverged') {
        reason = 'Redis contradicts the stored history';
        break;
      }
      await store.deleteEvents(events);
      if (!reason) return events.length === batchSize;
      events = await store.readEvents(batchSize);
    } while (events.length > 0);

    // Nothing was waiting after meta was read, so both must agree now. They do
    // not when Redis lost writes in a crash or PostgreSQL was restored.
    const lastSeq = await readLastSeq(client, matchId);
    if (!reason && meta?.seq !== lastSeq) reason = 'Redis and the stored history differ';
    if (!reason) return false;

    const state = await readCurrentCells(client, city.id, matchId);
    await store.replaceState({ ...state, matchId, seq: lastSeq, epoch: randomUUID() });
    log[reason === 'new match' ? 'info' : 'warn'](
      { reason, matchId, seq: lastSeq, heldCells: state.cells.length, dropped: events.length },
      'Rebuilt Redis from PostgreSQL',
    );
    return false;
  }

  async #pause(milliseconds: number): Promise<void> {
    await sleep(milliseconds, undefined, { signal: this.#stopping.signal }).catch(() => undefined);
  }
}
