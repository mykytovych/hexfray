import type { DeltaMessage, Region, SnapshotMessage, SubscribeMessage } from '@hexfray/shared';
import type { MirrorListener } from '../game/city-mirror.ts';
import type { CaptureNotice, CityState } from '../game/game-store.ts';

/** The part of a WebSocket that the hub needs. */
export interface Connection {
  /** Bytes that were sent but have not left this computer yet. */
  readonly bufferedAmount: number;
  send(data: string): void;
  /** Ends the connection at once, without waiting for the other side. */
  terminate(): void;
}

/** Options for {@link Hub}. */
export interface HubOptions {
  /** Returns the current state of the city. */
  readonly getState: () => CityState | undefined;
  /** Above this many unsent bytes a client gets no more changes for now. */
  readonly maxBufferedBytes?: number;
  /** A client that stays above the limit for this long is disconnected. */
  readonly maxLagMs?: number;
}

/** A client and what it follows. */
export interface Subscriber {
  readonly connection: Connection;
  readonly topics: Set<Topic>;
  /** Regions that need a snapshot before further changes make sense. */
  readonly outdated: Set<Topic>;
  /** When the client fell behind, in milliseconds. */
  laggingSince: number | undefined;
}

/** A region, who follows it and what they have not been told yet. */
interface Topic {
  readonly region: Region;
  readonly subscribers: Set<Subscriber>;
  /** Latest team of each changed cell. */
  readonly changes: Map<number, number>;
  from: number;
  to: number;
}

/**
 * Sends changes to the clients that look at them.
 *
 * Changes are collected for a moment and sent together by {@link Hub.flush}.
 * Each message is encoded once, no matter how many clients receive it.
 *
 * The hub never queues changes for a slow client. It marks the region as
 * outdated, and sends its current state once the client has caught up. Memory
 * per client therefore stays limited, and nobody has to watch old changes.
 */
export class Hub implements MirrorListener {
  readonly #getState: HubOptions['getState'];
  readonly #maxBufferedBytes: number;
  readonly #maxLagMs: number;
  readonly #topics = new Map<string, Topic>();
  readonly #changedTopics = new Set<Topic>();
  /** Clients with at least one outdated region. */
  readonly #waiting = new Set<Subscriber>();

  constructor({ getState, maxBufferedBytes = 256 * 1024, maxLagMs = 10_000 }: HubOptions) {
    this.#getState = getState;
    this.#maxBufferedBytes = maxBufferedBytes;
    this.#maxLagMs = maxLagMs;
  }

  /** Registers a client, which follows nothing yet. */
  add(connection: Connection): Subscriber {
    return { connection, topics: new Set(), outdated: new Set(), laggingSince: undefined };
  }

  /** Forgets a client. */
  remove(subscriber: Subscriber): void {
    for (const topic of subscriber.topics) this.#leave(subscriber, topic);
    this.#waiting.delete(subscriber);
  }

  /**
   * Replaces the regions that a client follows.
   *
   * @param regions - All regions of the city by id. Unknown ids are ignored.
   * @returns How many regions the client needs a snapshot for.
   */
  subscribe(
    subscriber: Subscriber,
    message: SubscribeMessage,
    regions: ReadonlyMap<string, Region>,
  ): number {
    const state = this.#getState();
    const wanted = new Map(message.regions);
    for (const topic of subscriber.topics) {
      if (!wanted.has(topic.region.id)) this.#leave(subscriber, topic);
    }
    for (const [id, knownSeq] of wanted) {
      const region = regions.get(id);
      if (!region) continue;
      const topic = this.#topicOf(region);
      topic.subscribers.add(subscriber);
      subscriber.topics.add(topic);
      const current = state?.regionSeqs.get(id) ?? 0;
      // Changes that still wait for the next flush will reach this client too.
      const alreadySent = topic.changes.size > 0 ? topic.from : current;
      const upToDate =
        message.epoch !== null &&
        message.epoch === state?.epoch &&
        knownSeq !== null &&
        knownSeq >= alreadySent &&
        knownSeq <= current;
      if (upToDate) subscriber.outdated.delete(topic);
      else this.#markOutdated(subscriber, topic);
    }
    const snapshots = subscriber.outdated.size;
    this.#sendSnapshot(subscriber, Date.now());
    return snapshots;
  }

  onCapture({ region, regionSeq, cell, teamId }: CaptureNotice): void {
    const topic = this.#topics.get(region);
    if (!topic) return;
    if (topic.changes.size === 0) topic.from = regionSeq - 1;
    topic.to = regionSeq;
    topic.changes.set(cell, teamId);
    this.#changedTopics.add(topic);
  }

  onReload(changedRegions: ReadonlySet<string>, newEpoch: boolean): void {
    for (const topic of this.#topics.values()) {
      if (!newEpoch && !changedRegions.has(topic.region.id)) continue;
      topic.changes.clear();
      this.#changedTopics.delete(topic);
      for (const subscriber of topic.subscribers) this.#markOutdated(subscriber, topic);
    }
  }

  /** Sends everything that has collected since the last call. */
  flush(now = Date.now()): void {
    const epoch = this.#getState()?.epoch;
    if (epoch === undefined) return;

    for (const topic of this.#changedTopics) {
      let data: string | undefined;
      for (const subscriber of topic.subscribers) {
        if (subscriber.outdated.has(topic)) continue;
        if (this.#isBehind(subscriber)) {
          this.#markOutdated(subscriber, topic);
          continue;
        }
        data ??= encodeDelta(epoch, topic);
        subscriber.connection.send(data);
      }
      topic.changes.clear();
    }
    this.#changedTopics.clear();
    for (const subscriber of this.#waiting) this.#sendSnapshot(subscriber, now);
  }

  #topicOf(region: Region): Topic {
    let topic = this.#topics.get(region.id);
    if (!topic) {
      topic = { region, subscribers: new Set(), changes: new Map(), from: 0, to: 0 };
      this.#topics.set(region.id, topic);
    }
    return topic;
  }

  #leave(subscriber: Subscriber, topic: Topic): void {
    topic.subscribers.delete(subscriber);
    subscriber.topics.delete(topic);
    subscriber.outdated.delete(topic);
    if (topic.subscribers.size > 0) return;
    this.#topics.delete(topic.region.id);
    this.#changedTopics.delete(topic);
  }

  #markOutdated(subscriber: Subscriber, topic: Topic): void {
    subscriber.outdated.add(topic);
    this.#waiting.add(subscriber);
  }

  #isBehind({ connection }: Subscriber): boolean {
    return connection.bufferedAmount > this.#maxBufferedBytes;
  }

  #sendSnapshot(subscriber: Subscriber, now: number): void {
    const state = this.#getState();
    if (!state) return;
    if (this.#isBehind(subscriber)) {
      subscriber.laggingSince ??= now;
      if (now - subscriber.laggingSince > this.#maxLagMs) {
        this.remove(subscriber);
        subscriber.connection.terminate();
      }
      return;
    }
    if (subscriber.outdated.size > 0) {
      subscriber.connection.send(encodeSnapshot(state, subscriber.outdated));
    }
    subscriber.outdated.clear();
    subscriber.laggingSince = undefined;
    this.#waiting.delete(subscriber);
  }
}

function encodeDelta(epoch: string, { region, from, to, changes }: Topic): string {
  const message: DeltaMessage = {
    type: 'delta',
    epoch,
    region: region.id,
    from,
    to,
    changes: [...changes],
  };
  return JSON.stringify(message);
}

function encodeSnapshot(state: CityState, topics: Iterable<Topic>): string {
  const message: SnapshotMessage = {
    type: 'snapshot',
    epoch: state.epoch,
    regions: Array.from(topics, ({ region }) => ({
      id: region.id,
      seq: state.regionSeqs.get(region.id) ?? 0,
      owners: state.owners.subarray(region.first, region.first + region.count).toString('base64'),
    })),
  };
  return JSON.stringify(message);
}
