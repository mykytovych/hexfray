import { setTimeout as sleep } from 'node:timers/promises';
import { parseNotice, type CaptureNotice, type CityState, type GameStore } from './game-store.ts';
import type { KeeperLog } from './match-keeper.ts';
import type { GameRedis } from './redis.ts';

/** Receives the changes of a {@link CityMirror}. */
export interface MirrorListener {
  /** One cell has a new owner. */
  onCapture(notice: CaptureNotice): void;
  /**
   * The state was read again.
   *
   * @param changedRegions - Regions whose number is different now.
   * @param newEpoch - Whether all numbers started over, which affects every
   * region.
   */
  onReload(changedRegions: ReadonlySet<string>, newEpoch: boolean): void;
}

/** Options for {@link CityMirror}. */
export interface CityMirrorOptions {
  readonly redis: GameRedis;
  readonly store: GameStore;
  readonly log: Pick<KeeperLog, 'warn' | 'error'>;
  /** Pause between two comparisons with Redis. */
  readonly checkMs?: number;
}

/**
 * Keeps a copy of the live state in the memory of this server.
 *
 * Every server reads the state once and then follows the messages that the
 * capture script publishes. Redis therefore sends each capture once per server
 * and not once per player.
 *
 * Redis does not repeat messages that a server misses, for example while it is
 * disconnected. Captures have gapless numbers, so the mirror notices a gap and
 * reads the state again. A regular comparison also finds a missing message that
 * nothing follows.
 */
export class CityMirror {
  readonly #store: GameStore;
  readonly #subscriber: GameRedis;
  readonly #log: CityMirrorOptions['log'];
  readonly #checkMs: number;
  readonly #stopping = new AbortController();
  #listener: MirrorListener | undefined;
  #state: CityState | undefined;
  #checking: Promise<void> | undefined;
  #loading: Promise<void> | undefined;
  #loadAgain = false;
  /** Messages that arrived while the state was being read. */
  #waiting: CaptureNotice[] = [];

  constructor({ redis, store, log, checkMs = 5000 }: CityMirrorOptions) {
    this.#store = store;
    this.#log = log;
    this.#checkMs = checkMs;
    // A connection that waits for messages cannot run other commands. It may
    // queue the subscription, which has to survive a slow start of Redis.
    this.#subscriber = redis.duplicate({ disableOfflineQueue: false });
    this.#subscriber.on('error', (error: unknown) => {
      log.error({ err: error }, 'Live update connection error');
    });
    // Also after a reconnect, because messages were lost in between.
    this.#subscriber.on('ready', () => {
      this.#reload();
    });
  }

  /** Current state, or `undefined` while there is none. Changes in place. */
  get state(): CityState | undefined {
    return this.#state;
  }

  /** Sets the object that hears about changes. */
  listen(listener: MirrorListener): void {
    this.#listener = listener;
  }

  /** Connects in the background. */
  start(): void {
    const report = (error: unknown) => {
      if (!this.#stopping.signal.aborted) {
        this.#log.error({ err: error }, 'Live updates could not start');
      }
    };
    this.#subscriber.connect().catch(report);
    this.#subscriber
      .subscribe(this.#store.channel, (message) => {
        this.#receive(message);
      })
      .catch(report);
    this.#checking ??= this.#check();
  }

  /** Disconnects. */
  async stop(): Promise<void> {
    this.#stopping.abort();
    if (this.#subscriber.isOpen) this.#subscriber.destroy();
    await this.#checking;
    await this.#loading;
  }

  #receive(message: string): void {
    const notice = parseNotice(message);
    if (notice === 'reset') {
      this.#reload();
    } else if (this.#loading) {
      this.#waiting.push(notice);
    } else if (!this.#apply(notice)) {
      this.#waiting.push(notice);
      this.#reload();
    }
  }

  /** Returns `false` when something before this message is missing. */
  #apply(notice: CaptureNotice): boolean {
    const state = this.#state;
    if (state?.epoch !== notice.epoch) return false;
    if (notice.seq <= state.seq) return true;
    if (notice.seq !== state.seq + 1) return false;
    state.seq = notice.seq;
    state.owners[notice.cell] = notice.teamId;
    state.regionSeqs.set(notice.region, notice.regionSeq);
    this.#listener?.onCapture(notice);
    return true;
  }

  #reload(): void {
    if (this.#loading) {
      // The running read may have happened before the latest change.
      this.#loadAgain = true;
      return;
    }
    this.#loading = this.#load().finally(() => {
      this.#loading = undefined;
      const incomplete = this.#waiting.splice(0).some((notice) => !this.#apply(notice));
      if ((incomplete || this.#loadAgain) && !this.#stopping.signal.aborted) this.#reload();
    });
  }

  async #load(): Promise<void> {
    this.#loadAgain = false;
    try {
      const next = await this.#store.readCity();
      // While Redis is being rebuilt, showing the last known map is better
      // than showing nothing. A message follows when the rebuild is done.
      if (!next) return;
      const previous = this.#state;
      this.#state = next;
      const changed = new Set<string>();
      for (const region of new Set([
        ...next.regionSeqs.keys(),
        ...(previous?.regionSeqs.keys() ?? []),
      ])) {
        if (next.regionSeqs.get(region) !== previous?.regionSeqs.get(region)) changed.add(region);
      }
      this.#listener?.onReload(changed, previous?.epoch !== next.epoch);
    } catch (error) {
      if (!this.#stopping.signal.aborted) {
        this.#log.warn({ err: error }, 'The live state could not be read');
      }
    }
  }

  async #check(): Promise<void> {
    const { signal } = this.#stopping;
    while (!signal.aborted) {
      await sleep(this.#checkMs, undefined, { signal }).catch(() => undefined);
      const meta = await this.#store.readMeta().catch(() => undefined);
      if (!meta) continue;
      // Gives messages that are on their way the time to arrive.
      await sleep(this.#checkMs / 5, undefined, { signal }).catch(() => undefined);
      const state = this.#state;
      if (state?.epoch !== meta.epoch || state.seq < meta.seq) this.#reload();
    }
  }
}
