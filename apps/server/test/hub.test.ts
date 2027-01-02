import type { Region, ServerMessage } from '@hexfray/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CityState } from '../src/game/game-store.ts';
import { Hub, type Connection } from '../src/realtime/hub.ts';

const north: Region = { id: 'north', first: 0, count: 3, bounds: [0, 0, 1, 1] };
const south: Region = { id: 'south', first: 3, count: 2, bounds: [0, 0, 1, 1] };
const regions = new Map([north, south].map((region) => [region.id, region]));

let state: CityState;
let hub: Hub;

beforeEach(() => {
  state = { epoch: 'e1', seq: 0, owners: Buffer.alloc(5), regionSeqs: new Map() };
  hub = new Hub({ getState: () => state, maxBufferedBytes: 100, maxLagMs: 1000 });
});

/** A connection that remembers what it was sent. */
function connect(...follow: string[]) {
  const connection = {
    bufferedAmount: 0,
    received: [] as ServerMessage[],
    send: (data: string) => {
      connection.received.push(JSON.parse(data) as ServerMessage);
    },
    terminate: vi.fn<Connection['terminate']>(),
    /** Returns and forgets what has arrived. */
    take: () => connection.received.splice(0),
  };
  const subscriber = hub.add(connection);
  subscribe(subscriber, null, ...follow.map((id): [string, null] => [id, null]));
  return { connection, subscriber };
}

function subscribe(
  subscriber: ReturnType<Hub['add']>,
  epoch: string | null,
  ...follow: [string, number | null][]
) {
  hub.subscribe(subscriber, { type: 'subscribe', epoch, regions: follow }, regions);
}

/** Changes a cell as the mirror would do it. */
function capture(region: Region, cell: number, teamId: number) {
  const regionSeq = (state.regionSeqs.get(region.id) ?? 0) + 1;
  state.seq++;
  state.owners[cell] = teamId;
  state.regionSeqs.set(region.id, regionSeq);
  hub.onCapture({ epoch: 'e1', seq: state.seq, cell, region: region.id, regionSeq, teamId });
}

const snapshotOf = (id: string, seq: number, owners: number[]) => ({
  type: 'snapshot',
  epoch: state.epoch,
  regions: [{ id, seq, owners: Buffer.from(owners).toString('base64') }],
});

describe('subscribe', () => {
  it('sends the owners of the chosen region only', () => {
    capture(south, 4, 2);
    const { connection } = connect('south');
    expect(connection.take()).toEqual([snapshotOf('south', 1, [0, 2])]);
  });

  it('sends nothing to a client that already knows everything', () => {
    const { connection, subscriber } = connect();
    capture(north, 0, 1);
    subscribe(subscriber, 'e1', ['north', 1]);
    expect(connection.take()).toEqual([]);
    capture(north, 1, 1);
    hub.flush();
    expect(connection.take()).toMatchObject([{ type: 'delta', from: 1, to: 2 }]);
  });

  it.each([
    ['missed a change', 'e1', 0],
    ['has numbers from another epoch', 'e0', 1],
    ['claims to know the future', 'e1', 9],
  ])('sends a snapshot to a client that %s', (_case, epoch, seq) => {
    const { connection, subscriber } = connect();
    capture(north, 0, 1);
    subscribe(subscriber, epoch, ['north', seq]);
    expect(connection.take()).toEqual([snapshotOf('north', 1, [1, 0, 0])]);
  });

  it('sends no snapshot for a change that is about to be sent', () => {
    const { connection, subscriber } = connect('north');
    connection.take();
    capture(north, 0, 1);
    subscribe(subscriber, 'e1', ['north', 0], ['south', 0]);
    expect(connection.take()).toEqual([]);
    hub.flush();
    expect(connection.take()).toMatchObject([{ type: 'delta', from: 0, to: 1 }]);
  });

  it('stops changes of regions that are no longer chosen', () => {
    const { connection, subscriber } = connect('north');
    subscribe(subscriber, 'e1', ['south', 0]);
    connection.take();
    capture(north, 0, 1);
    hub.flush();
    expect(connection.take()).toEqual([]);
  });

  it('ignores unknown regions', () => {
    expect(connect('atlantis').connection.take()).toEqual([]);
  });
});

describe('flush', () => {
  it('combines changes and keeps only the last team of a cell', () => {
    const { connection } = connect('north');
    connection.take();
    capture(north, 0, 1);
    capture(north, 1, 1);
    capture(north, 0, 2);
    hub.flush();
    expect(connection.take()).toEqual([
      {
        type: 'delta',
        epoch: 'e1',
        region: 'north',
        from: 0,
        to: 3,
        changes: [
          [0, 2],
          [1, 1],
        ],
      },
    ]);
    hub.flush();
    expect(connection.take()).toEqual([]);
  });
});

describe('slow clients', () => {
  it('get the current state instead of a backlog', () => {
    const slow = connect('north').connection;
    const fast = connect('north').connection;
    slow.take();
    fast.take();

    slow.bufferedAmount = 101;
    for (let i = 0; i < 50; i++) {
      capture(north, i % 3, (i % 4) + 1);
      hub.flush(0);
    }
    expect(slow.take()).toEqual([]);
    expect(fast.take()).toHaveLength(50);

    slow.bufferedAmount = 0;
    hub.flush(500);
    expect(slow.take()).toEqual([snapshotOf('north', 50, [...state.owners.subarray(0, 3)])]);
    expect(slow.terminate).not.toHaveBeenCalled();
  });

  it('are disconnected when they do not recover', () => {
    const { connection } = connect('north');
    connection.bufferedAmount = 101;
    capture(north, 0, 1);
    hub.flush(0);
    hub.flush(1000);
    expect(connection.terminate).not.toHaveBeenCalled();
    hub.flush(1001);
    expect(connection.terminate).toHaveBeenCalledOnce();
  });
});

describe('onReload', () => {
  it('sends snapshots of changed regions only', () => {
    const { connection } = connect('north', 'south');
    connection.take();
    state.regionSeqs.set('south', 5);
    hub.onReload(new Set(['south']), false);
    hub.flush();
    expect(connection.take()).toEqual([snapshotOf('south', 5, [0, 0])]);
  });

  it('sends snapshots of all regions in a new epoch', () => {
    const { connection } = connect('north');
    connection.take();
    state = { ...state, epoch: 'e2' };
    hub.onReload(new Set(), true);
    hub.flush();
    expect(connection.take()).toEqual([snapshotOf('north', 0, [0, 0, 0])]);
  });
});
