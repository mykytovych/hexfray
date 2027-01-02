import type { ClientMessage, ServerMessage } from '@hexfray/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveClient, retryDelay } from './live-client.ts';

const north = '871e61489ffffff';
const south = '871e6148affffff';

/** Stands in for the WebSocket of the browser. */
class FakeSocket {
  static all: FakeSocket[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  readonly sent: ClientMessage[] = [];
  readonly close = vi.fn();

  constructor() {
    FakeSocket.all.push(this);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as ClientMessage);
  }

  receive(message: ServerMessage): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  welcome(): void {
    this.receive({ type: 'welcome', heartbeatMs: 1000 });
  }
}

const onRegion = vi.fn();
const onChanges = vi.fn();
const onStatus = vi.fn();
let client: LiveClient;

/** The newest connection. */
function socket(): FakeSocket {
  const latest = FakeSocket.all.at(-1);
  if (!latest) throw new Error('The client has not connected');
  return latest;
}

const snapshot = (epoch: string, seq: number, owners: number[] = [0]): ServerMessage => ({
  type: 'snapshot',
  epoch,
  regions: [{ id: north, seq, owners: btoa(String.fromCharCode(...owners)) }],
});

const delta = (from: number, to: number, epoch = 'e1'): ServerMessage => ({
  type: 'delta',
  epoch,
  region: north,
  from,
  to,
  changes: [[5, 2]],
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(1);
  vi.stubGlobal('WebSocket', FakeSocket);
  FakeSocket.all = [];
  client = new LiveClient({ url: 'ws://test', onRegion, onChanges, onStatus });
  client.follow([north]);
  client.connect();
});

afterEach(() => {
  client.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('retryDelay', () => {
  it('doubles the limit up to 30 seconds', () => {
    expect([0, 1, 2, 3, 4, 5, 50].map((failures) => retryDelay(failures, 1))).toEqual([
      1000, 2000, 4000, 8000, 16_000, 30_000, 30_000,
    ]);
  });

  it('spreads clients over the whole time', () => {
    expect(retryDelay(3, 0)).toBe(0);
    expect(retryDelay(3, 0.5)).toBe(4000);
  });
});

describe('following regions', () => {
  it('starts after the welcome and without any known numbers', () => {
    expect(socket().sent).toEqual([]);
    socket().welcome();
    expect(socket().sent).toEqual([{ type: 'subscribe', epoch: null, regions: [[north, null]] }]);
  });

  it('passes on snapshots and later changes', () => {
    socket().welcome();
    socket().receive(snapshot('e1', 3, [0, 4]));
    socket().receive(delta(3, 4));
    expect(onRegion).toHaveBeenCalledWith(north, new Uint8Array([0, 4]));
    expect(onChanges).toHaveBeenCalledWith([[5, 2]]);
  });

  it('ignores changes that the snapshot included, but not overlapping ones', () => {
    socket().welcome();
    socket().receive(snapshot('e1', 3));
    socket().receive(delta(1, 3));
    expect(onChanges).not.toHaveBeenCalled();
    socket().receive(delta(2, 5));
    expect(onChanges).toHaveBeenCalledOnce();
  });

  it('asks once for a snapshot when something is missing', () => {
    socket().welcome();
    socket().receive(snapshot('e1', 3));
    socket().receive(delta(4, 5));
    socket().receive(delta(5, 6));
    expect(onChanges).not.toHaveBeenCalled();
    expect(socket().sent.slice(1)).toEqual([
      { type: 'subscribe', epoch: 'e1', regions: [[north, null]] },
    ]);
  });

  it('tells the server when the view changes', () => {
    socket().welcome();
    socket().receive(snapshot('e1', 3));
    client.follow([north, south]);
    client.follow([north, south]);
    expect(socket().sent.slice(1)).toEqual([
      {
        type: 'subscribe',
        epoch: 'e1',
        regions: [
          [north, 3],
          [south, null],
        ],
      },
    ]);
  });
});

describe('reconnecting', () => {
  it('sends the known numbers', () => {
    socket().welcome();
    socket().receive(snapshot('e1', 3));
    socket().onclose?.({ code: 1012 });
    expect(onStatus).toHaveBeenLastCalledWith('offline');
    vi.advanceTimersByTime(1000);
    socket().welcome();
    expect(FakeSocket.all).toHaveLength(2);
    expect(socket().sent).toEqual([{ type: 'subscribe', epoch: 'e1', regions: [[north, 3]] }]);
  });

  it('waits longer after every failure and starts over after a stable connection', () => {
    for (const delay of [1000, 2000, 4000]) {
      const count = FakeSocket.all.length;
      socket().onclose?.({ code: 1006 });
      vi.advanceTimersByTime(delay - 1);
      expect(FakeSocket.all).toHaveLength(count);
      vi.advanceTimersByTime(1);
      expect(FakeSocket.all).toHaveLength(count + 1);
    }
    socket().receive({ type: 'welcome', heartbeatMs: 20_000 });
    vi.advanceTimersByTime(10_000);
    const count = FakeSocket.all.length;
    socket().onclose?.({ code: 1006 });
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(count + 1);
  });

  it('happens when the heartbeats stop', () => {
    socket().welcome();
    vi.advanceTimersByTime(2000);
    socket().receive({ type: 'heartbeat' });
    vi.advanceTimersByTime(2499);
    expect(onStatus).toHaveBeenLastCalledWith('online');
    vi.advanceTimersByTime(1);
    expect(onStatus).toHaveBeenLastCalledWith('offline');
  });

  it('asks rarely when there are too many connections', () => {
    socket().onclose?.({ code: 4429 });
    expect(onStatus).toHaveBeenLastCalledWith('crowded');
    vi.advanceTimersByTime(29_999);
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('stops when the page is too old', () => {
    socket().onclose?.({ code: 4406 });
    expect(onStatus).toHaveBeenLastCalledWith('outdated');
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('stops after closing', () => {
    client.close();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(socket().close).toHaveBeenCalled();
  });
});

describe('capture', () => {
  it('matches answers to requests', async () => {
    socket().welcome();
    const first = client.capture(1);
    const second = client.capture(2);
    const result = (requestId: number, seq: number): ServerMessage => ({
      type: 'captureResult',
      requestId,
      result: { status: 'captured', seq, nextCaptureInMs: 0 },
    });
    socket().receive(result(1, 20));
    socket().receive(result(0, 10));
    await expect(first).resolves.toMatchObject({ seq: 10 });
    await expect(second).resolves.toMatchObject({ seq: 20 });
  });

  it('fails without a connection, when it is lost, and without an answer', async () => {
    await expect(client.capture(1)).rejects.toThrow('Not connected');
    socket().receive({ type: 'welcome', heartbeatMs: 60_000 });
    const unanswered = expect(client.capture(1)).rejects.toThrow('did not answer');
    await vi.advanceTimersByTimeAsync(10_000);
    await unanswered;
    const lost = expect(client.capture(1)).rejects.toThrow('connection was lost');
    socket().onclose?.({ code: 1006 });
    await lost;
  });
});
