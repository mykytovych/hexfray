import { captureResultSchema, type CaptureResult, type Player } from '@hexfray/shared';
import { DEFAULT_LIMITS, type Limits } from './limits.ts';
import { withBinaryReplies, type GameRedis, type ReadCityReply } from './redis.ts';

/** How many captures may wait for PostgreSQL before new ones are refused. */
export const MAX_UNSAVED_EVENTS = 100_000;

/** Identifies the state that Redis currently holds. */
export interface GameMeta {
  readonly matchId: number;
  /** Changes with every rebuild. Numbers from different epochs do not compare. */
  readonly epoch: string;
  /** Number of the last capture. */
  readonly seq: number;
}

/** The live state of a city at one moment. */
export interface CityState {
  readonly epoch: string;
  /** Number of the last capture. */
  seq: number;
  /** Team of every cell: one byte per cell, 0 for nobody. */
  readonly owners: Buffer;
  /** Number of captures in each region since the epoch began. */
  readonly regionSeqs: Map<string, number>;
}

/** Live message about one capture. */
export interface CaptureNotice {
  readonly epoch: string;
  readonly seq: number;
  readonly cell: number;
  readonly region: string;
  readonly regionSeq: number;
  readonly teamId: number;
}

/** Message that replaces a {@link CaptureNotice} after a rebuild. */
const RESET = 'reset';

/**
 * Reads a message from {@link GameStore.channel}.
 *
 * @returns `reset` when the whole state was replaced.
 */
export function parseNotice(message: string): CaptureNotice | typeof RESET {
  if (message === RESET) return RESET;
  const [epoch = '', seq, cell, region = '', regionSeq, teamId] = message.split(' ');
  return {
    epoch,
    seq: Number(seq),
    cell: Number(cell),
    region,
    regionSeq: Number(regionSeq),
    teamId: Number(teamId),
  };
}

/** One accepted capture on its way to PostgreSQL. */
export interface CaptureEvent {
  /** Id of the stream entry. */
  readonly entryId: string;
  readonly matchId: number;
  readonly seq: number;
  readonly cell: number;
  readonly playerId: string;
  readonly teamId: number;
  /** 0 when nobody owned the cell before. */
  readonly previousTeamId: number;
  /** Milliseconds since 1970. */
  readonly capturedAt: number;
}

/** Complete ownership of a city, used to rebuild Redis. */
export interface GameState {
  readonly matchId: number;
  readonly epoch: string;
  readonly seq: number;
  readonly cellCount: number;
  readonly cells: readonly { cell: number; teamId: number; playerId: string }[];
}

/** Options for {@link GameStore}. */
export interface GameStoreOptions {
  readonly limits?: Limits;
  readonly maxUnsavedEvents?: number;
}

/** The live state of one city in Redis. */
export class GameStore {
  /** Redis channel that announces every change. */
  readonly channel: string;
  readonly #redis: GameRedis;
  readonly #keys;
  readonly #limitKey: (scope: 'player' | 'address', id: string) => string;
  readonly #limits: Limits;
  readonly #maxUnsavedEvents: number;

  constructor(
    redis: GameRedis,
    citySlug: string,
    { limits = DEFAULT_LIMITS, maxUnsavedEvents = MAX_UNSAVED_EVENTS }: GameStoreOptions = {},
  ) {
    this.#redis = redis;
    this.#limits = limits;
    this.#maxUnsavedEvents = maxUnsavedEvents;
    // Redis Cluster places keys with the same text in braces on the same
    // node, and a script can only use keys of one node.
    const key = (name: string) => `hexfray:{${citySlug}}:${name}`;
    this.channel = key('live');
    this.#limitKey = (scope, id) => key(`limit:captures:${scope}:${id}`);
    this.#keys = {
      meta: key('meta'),
      owners: key('owners'),
      holders: key('holders'),
      teamScores: key('team-scores'),
      playerScores: key('player-scores'),
      regionSeqs: key('region-seqs'),
      events: key('events'),
    };
  }

  /**
   * Captures a cell for the team of a player.
   *
   * @param region - Region of the cell. The caller looks it up, because Redis
   * does not know the grid.
   * @param address - Network address of the player, for the shared limit.
   */
  async capture(
    cell: number,
    region: string,
    player: Pick<Player, 'id' | 'teamId'>,
    address: string,
  ): Promise<CaptureResult> {
    const k = this.#keys;
    const { captureCooldownMs, playerCaptures, addressCaptures } = this.#limits;
    const [status, detail, waitMs] = await this.#redis.captureCell(
      [
        k.meta,
        k.owners,
        k.holders,
        k.teamScores,
        k.playerScores,
        k.regionSeqs,
        k.events,
        this.#limitKey('player', player.id),
        this.#limitKey('address', address),
      ],
      [
        `${cell}`,
        region,
        player.id,
        `${player.teamId}`,
        `${this.#maxUnsavedEvents}`,
        this.channel,
        `${captureCooldownMs}`,
        `${playerCaptures.burst}`,
        `${playerCaptures.refillMs}`,
        `${addressCaptures.burst}`,
        `${addressCaptures.refillMs}`,
      ],
    );
    return captureResultSchema.parse(
      status === 'captured'
        ? { status, seq: detail, nextCaptureInMs: waitMs }
        : status === 'limited'
          ? { status, scope: detail, retryAfterMs: waitMs }
          : { status, reason: detail },
    );
  }

  /**
   * Reads the complete live state.
   *
   * @returns `undefined` while there is none.
   */
  async readCity(): Promise<CityState | undefined> {
    const k = this.#keys;
    // Owners are not text, and decoding them as text would change them. The
    // types of the library do not know the shape of a script reply.
    const reply = (await withBinaryReplies(this.#redis).readCity([
      k.meta,
      k.owners,
      k.regionSeqs,
    ])) as ReadCityReply;
    if (!reply) return undefined;
    const [epoch, seq, owners, pairs] = reply;
    const regionSeqs = new Map<string, number>();
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      regionSeqs.set(String(pairs[i]), Number(pairs[i + 1]));
    }
    return { epoch: epoch.toString(), seq, owners, regionSeqs };
  }

  /** Returns how many cells each team and each player holds. */
  async readScores(): Promise<{ teams: Map<number, number>; players: Map<string, number> }> {
    const [teams, players] = await Promise.all([
      this.#redis.hGetAll(this.#keys.teamScores),
      this.#redis.zRangeWithScores(this.#keys.playerScores, 0, -1),
    ]);
    return {
      teams: new Map(Object.entries(teams).map(([id, count]) => [Number(id), Number(count)])),
      players: new Map(players.map(({ value, score }) => [value, score])),
    };
  }

  /** Returns `undefined` while there is no state. */
  async readMeta(): Promise<GameMeta | undefined> {
    const { matchId, epoch, seq } = await this.#redis.hGetAll(this.#keys.meta);
    if (matchId === undefined || epoch === undefined || seq === undefined) return undefined;
    return { matchId: Number(matchId), epoch, seq: Number(seq) };
  }

  /** Refuses new captures until the next {@link replaceState}. */
  async close(): Promise<void> {
    await this.#redis.del(this.#keys.meta);
  }

  /** Returns the oldest captures that are not in PostgreSQL yet. */
  async readEvents(count: number): Promise<CaptureEvent[]> {
    const entries = await this.#redis.xRange(this.#keys.events, '-', '+', { COUNT: count });
    return (entries ?? []).map(({ id, message }) => ({
      entryId: id,
      matchId: Number(message.matchId),
      seq: Number(message.seq),
      cell: Number(message.cell),
      playerId: message.player ?? '',
      teamId: Number(message.team),
      previousTeamId: Number(message.previous),
      capturedAt: Number(message.at),
    }));
  }

  /** Removes captures after PostgreSQL has stored them. */
  async deleteEvents(events: readonly CaptureEvent[]): Promise<void> {
    if (events.length === 0) return;
    await this.#redis.xDel(
      this.#keys.events,
      events.map((event) => event.entryId),
    );
  }

  /**
   * Replaces everything that Redis knows about the city.
   *
   * Runs as one transaction, so a capture sees either the old state or the
   * complete new one. Captures that were not saved yet are dropped.
   */
  async replaceState(state: GameState): Promise<void> {
    const k = this.#keys;
    const owners = Buffer.alloc(state.cellCount);
    const holders: [string, string][] = [];
    const teams = new Map<number, number>();
    const players = new Map<string, number>();
    for (const { cell, teamId, playerId } of state.cells) {
      owners[cell] = teamId;
      holders.push([`${cell}`, playerId]);
      teams.set(teamId, (teams.get(teamId) ?? 0) + 1);
      players.set(playerId, (players.get(playerId) ?? 0) + 1);
    }

    const transaction = this.#redis.multi().del(Object.values(k)).set(k.owners, owners);
    if (state.cells.length > 0) {
      transaction
        .hSet(k.holders, holders)
        .hSet(
          k.teamScores,
          [...teams].map(([id, count]): [string, string] => [`${id}`, `${count}`]),
        )
        .zAdd(
          k.playerScores,
          [...players].map(([value, score]) => ({ value, score })),
        );
    }
    await transaction
      .hSet(k.meta, { matchId: state.matchId, epoch: state.epoch, seq: state.seq })
      .publish(this.channel, RESET)
      .exec();
  }
}
