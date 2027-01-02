/** Size and speed of a token bucket. */
export interface BucketLimit {
  /** How many actions are possible in a row after a pause. */
  readonly burst: number;
  /** Milliseconds until one more action is possible. */
  readonly refillMs: number;
}

/** How often one player or one network address may do something. */
export interface Limits {
  /** Shortest time between two captures of a player. */
  readonly captureCooldownMs: number;
  /** Captures of one player. */
  readonly playerCaptures: BucketLimit;
  /**
   * Captures of all players with the same address. Homes, schools and mobile
   * networks share one address, so this must allow for several players.
   */
  readonly addressCaptures: BucketLimit;
  /** New players from the same address. */
  readonly addressJoins: BucketLimit;
  /** Open connections from the same address. */
  readonly addressConnections: number;
}

/** Limits for a public server. */
export const DEFAULT_LIMITS: Limits = {
  captureCooldownMs: 1000,
  playerCaptures: { burst: 10, refillMs: 3000 },
  addressCaptures: { burst: 60, refillMs: 200 },
  addressJoins: { burst: 20, refillMs: 10_000 },
  addressConnections: 20,
};

/**
 * Token bucket in the memory of this process.
 *
 * For things that belong to one connection and therefore to one server. Asking
 * Redis about every message would cost more than handling the message.
 */
export class LocalBucket {
  readonly #limit: BucketLimit;
  #tokens: number;
  #at: number;

  constructor(limit: BucketLimit, now = Date.now()) {
    this.#limit = limit;
    this.#tokens = limit.burst;
    this.#at = now;
  }

  /**
   * Takes tokens from the bucket.
   *
   * @returns Whether there were any left. An expensive action can take more
   * than there are, and the next ones then have to wait longer.
   */
  take(cost = 1, now = Date.now()): boolean {
    const { burst, refillMs } = this.#limit;
    this.#tokens = Math.min(burst, this.#tokens + Math.max(0, now - this.#at) / refillMs);
    this.#at = now;
    if (this.#tokens <= 0) return false;
    this.#tokens -= cost;
    return true;
  }
}
