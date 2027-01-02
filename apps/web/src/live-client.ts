import {
  CLOSE_CODES,
  PROTOCOL,
  serverMessageSchema,
  type CaptureResult,
  type ClientMessage,
  type DeltaMessage,
  type ServerMessage,
  type SnapshotMessage,
} from '@hexfray/shared';

/** State of the connection. */
export type LiveStatus =
  | 'connecting'
  | 'online'
  /** Waiting to connect again. */
  | 'offline'
  /** Like offline, because too many connections share the network address. */
  | 'crowded'
  /** The server speaks a newer version. Only reloading the page helps. */
  | 'outdated';

/** Options for {@link LiveClient}. */
export interface LiveClientOptions {
  readonly url: string;
  /** Called with the teams of all cells of a region, in the order of the cells. */
  readonly onRegion: (regionId: string, owners: Uint8Array) => void;
  /** Called with the number of each changed cell and its team. */
  readonly onChanges: (changes: readonly (readonly [cell: number, teamId: number])[]) => void;
  readonly onStatus: (status: LiveStatus) => void;
}

const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;
/** After this many failures the delay has reached its maximum. */
const MAX_FAILURES = Math.ceil(Math.log2(MAX_RETRY_MS / FIRST_RETRY_MS));
/** A connection that lasts this long proves that the server works again. */
const STABLE_MS = 10_000;
/** How long to wait for a connection or an answer. */
const ANSWER_TIMEOUT_MS = 10_000;

/**
 * Returns how long to wait before connecting again.
 *
 * The limit doubles with every failure, so a broken server is not flooded. The
 * random part matters just as much: after a restart all clients lose their
 * connection at the same moment, and without it they would all return at the
 * same moment too.
 *
 * @param failures - Number of failed attempts so far.
 * @param random - Number from 0 to 1.
 */
export function retryDelay(failures: number, random = Math.random()): number {
  return random * Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** failures);
}

/**
 * Connection to the live updates of the game.
 *
 * It remembers the last number of every region it has seen. After a reconnect
 * it sends these numbers, and the server only answers for regions that have
 * changed in the meantime.
 */
export class LiveClient {
  readonly #options: LiveClientOptions;
  readonly #answers = new Map<
    number,
    { resolve: (result: CaptureResult) => void; reject: (error: Error) => void }
  >();
  /** Last known number of each region in the current epoch. */
  readonly #known = new Map<string, number>();
  #epoch: string | null = null;
  #regions: readonly string[] = [];
  #socket: WebSocket | undefined;
  #online = false;
  #onlineSince = 0;
  #failures = 0;
  #requestId = 0;
  #heartbeatMs = ANSWER_TIMEOUT_MS;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #silenceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: LiveClientOptions) {
    this.#options = options;
  }

  /**
   * Connects, or replaces the current connection.
   *
   * The server reads the session while connecting, so this is also needed after
   * joining a team.
   */
  connect(): void {
    this.#disconnect();
    this.#options.onStatus('connecting');
    const socket = new WebSocket(this.#options.url, PROTOCOL);
    this.#socket = socket;
    this.#expectMessage(ANSWER_TIMEOUT_MS);
    socket.onmessage = ({ data }) => {
      this.#receive(data);
    };
    // An error is always followed by this event.
    socket.onclose = ({ code }) => {
      this.#closed(code);
    };
  }

  /** Disconnects for good. */
  close(): void {
    this.#disconnect();
  }

  /** Chooses the regions to follow. */
  follow(regionIds: readonly string[]): void {
    const same =
      regionIds.length === this.#regions.length &&
      regionIds.every((id, index) => id === this.#regions[index]);
    if (same) return;
    this.#regions = [...regionIds];
    if (this.#online) this.#subscribe();
  }

  /**
   * Asks the server to capture a cell.
   *
   * @throws When there is no answer. The cell may still have been captured, and
   * the map will show it in that case.
   */
  capture(cell: number): Promise<CaptureResult> {
    if (!this.#online) return Promise.reject(new Error('Not connected'));
    const requestId = this.#requestId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#answers.delete(requestId);
        reject(new Error('The server did not answer'));
      }, ANSWER_TIMEOUT_MS);
      this.#answers.set(requestId, {
        resolve: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.#send({ type: 'capture', requestId, cell });
    });
  }

  #receive(data: unknown): void {
    this.#expectMessage(this.#heartbeatMs * 2.5);
    const message = parse(data);
    switch (message?.type) {
      case 'welcome':
        this.#heartbeatMs = message.heartbeatMs;
        this.#expectMessage(this.#heartbeatMs * 2.5);
        this.#online = true;
        this.#onlineSince = Date.now();
        this.#options.onStatus('online');
        this.#subscribe();
        break;
      case 'snapshot':
        this.#applySnapshot(message);
        break;
      case 'delta':
        this.#applyDelta(message);
        break;
      case 'captureResult':
        this.#answers.get(message.requestId)?.resolve(message.result);
        this.#answers.delete(message.requestId);
        break;
      case 'heartbeat':
      case undefined:
        break;
    }
  }

  #applySnapshot({ epoch, regions }: SnapshotMessage): void {
    if (epoch !== this.#epoch) this.#known.clear();
    this.#epoch = epoch;
    for (const { id, seq, owners } of regions) {
      this.#known.set(id, seq);
      this.#options.onRegion(
        id,
        Uint8Array.from(atob(owners), (byte) => byte.charCodeAt(0)),
      );
    }
  }

  #applyDelta({ epoch, region, from, to, changes }: DeltaMessage): void {
    const known = this.#known.get(region);
    // The region left the view, or a snapshot is on its way.
    if (epoch !== this.#epoch || known === undefined) return;
    // The snapshot has included these changes already.
    if (to <= known) return;
    if (from > known) {
      // Something is missing. Forgetting the number requests a snapshot, and
      // ignores further changes until it arrives.
      this.#known.delete(region);
      this.#subscribe();
      return;
    }
    this.#known.set(region, to);
    this.#options.onChanges(changes);
  }

  #subscribe(): void {
    const regions = this.#regions.map((id): [string, number | null] => [
      id,
      this.#known.get(id) ?? null,
    ]);
    this.#send({ type: 'subscribe', epoch: this.#epoch, regions });
  }

  #send(message: ClientMessage): void {
    this.#socket?.send(JSON.stringify(message));
  }

  /** Ends the connection if nothing arrives in time. */
  #expectMessage(milliseconds: number): void {
    clearTimeout(this.#silenceTimer);
    this.#silenceTimer = setTimeout(() => {
      // A close event could take minutes when the network is gone.
      this.#closed();
    }, milliseconds);
  }

  #closed(code?: number): void {
    const wasStable = this.#online && Date.now() - this.#onlineSince >= STABLE_MS;
    this.#disconnect();
    if (code === CLOSE_CODES.unsupportedProtocol) {
      this.#options.onStatus('outdated');
      return;
    }
    const crowded = code === CLOSE_CODES.tooManyConnections;
    // A place only becomes free when somebody leaves, so asking often is useless.
    if (crowded) this.#failures = MAX_FAILURES;
    else if (wasStable) this.#failures = 0;
    this.#options.onStatus(crowded ? 'crowded' : 'offline');
    this.#retryTimer = setTimeout(() => {
      this.connect();
    }, retryDelay(this.#failures));
    this.#failures++;
  }

  #disconnect(): void {
    clearTimeout(this.#retryTimer);
    clearTimeout(this.#silenceTimer);
    this.#online = false;
    if (this.#socket) {
      // Late events of the old connection must not affect the new one.
      this.#socket.onmessage = null;
      this.#socket.onclose = null;
      this.#socket.close();
      this.#socket = undefined;
    }
    for (const { reject } of this.#answers.values()) reject(new Error('The connection was lost'));
    this.#answers.clear();
  }
}

function parse(data: unknown): ServerMessage | undefined {
  if (typeof data !== 'string') return undefined;
  const result = serverMessageSchema.safeParse(JSON.parse(data));
  if (!result.success) console.error('Unexpected message from the server', result.error);
  return result.data;
}
