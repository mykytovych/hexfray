import { DEFAULT_LIMITS, type Limits } from './limits.ts';
import type { GameRedis } from './redis.ts';

/** Limits per network address that all servers share. */
export class AddressLimits {
  readonly #redis: GameRedis;
  readonly #limits: Limits;
  readonly #prefix: string;

  constructor(redis: GameRedis, citySlug: string, limits = DEFAULT_LIMITS) {
    this.#redis = redis;
    this.#limits = limits;
    this.#prefix = `hexfray:{${citySlug}}:limit`;
  }

  /**
   * Counts a new player.
   *
   * @returns 0 if joining is allowed, or the milliseconds to wait.
   */
  async join(address: string): Promise<number> {
    const { burst, refillMs } = this.#limits.addressJoins;
    return this.#redis.takeToken(`${this.#prefix}:joins:${address}`, burst, refillMs);
  }

  /**
   * Registers a connection.
   *
   * @param lifetimeMs - How long it counts without {@link renewConnections}.
   * @returns Whether the address may have another connection.
   */
  async openConnection(address: string, id: string, lifetimeMs: number): Promise<boolean> {
    const maximum = this.#limits.addressConnections;
    return (
      (await this.#redis.openConnection(this.#connections(address), id, maximum, lifetimeMs)) === 1
    );
  }

  /** Keeps connections registered. */
  async renewConnections(
    connections: readonly { id: string; address: string }[],
    lifetimeMs: number,
  ): Promise<void> {
    if (connections.length === 0) return;
    await this.#redis.renewConnections(
      connections.map(({ address }) => this.#connections(address)),
      connections.map(({ id }) => id),
      lifetimeMs,
    );
  }

  /** Removes a connection after it has ended. */
  async closeConnection(address: string, id: string): Promise<void> {
    await this.#redis.zRem(this.#connections(address), id);
  }

  #connections(address: string): string {
    return `${this.#prefix}:connections:${address}`;
  }
}
