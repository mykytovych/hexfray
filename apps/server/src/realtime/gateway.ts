import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  clientMessageSchema,
  CLOSE_CODES,
  LIVE_PATH,
  MAX_CLIENT_MESSAGE_BYTES,
  PROTOCOL,
  type ClientMessage,
  type Player,
  type Region,
  type ServerMessage,
} from '@hexfray/shared';
import type { FastifyInstance } from 'fastify';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import type { AddressReader } from '../client-address.ts';
import type { AddressLimits } from '../game/address-limits.ts';
import type { CaptureCell } from '../game/capture-cell.ts';
import type { CityGrid } from '../game/city-grid.ts';
import type { CityMirror } from '../game/city-mirror.ts';
import { LocalBucket, type BucketLimit } from '../game/limits.ts';
import { readSessionFromHeader } from '../session.ts';
import { Hub } from './hub.ts';

/** Options for {@link registerGateway}. */
export interface GatewayOptions {
  readonly grid: CityGrid;
  readonly mirror: CityMirror;
  readonly captureCell: CaptureCell;
  readonly addressLimits: AddressLimits;
  readonly addressOf: AddressReader;
  /** Pause between two heartbeats. */
  readonly heartbeatMs?: number;
  /** How long changes are collected before they are sent together. */
  readonly flushMs?: number;
}

/**
 * Messages of one connection: 20 per second, and 60 after a pause. Moving the
 * map quickly takes a few per second.
 */
const MESSAGE_LIMIT: BucketLimit = { burst: 60, refillMs: 50 };

/** A snapshot of this many regions counts as one more message. */
const REGIONS_PER_MESSAGE = 25;

/** Who is on the other side of a connection. */
interface Visitor {
  /** Identifies the connection in the limits of its address. */
  readonly id: string;
  readonly address: string;
  readonly player: Player | undefined;
}

/** How long clients may take to answer when the server closes connections. */
const CLOSE_TIMEOUT_MS = 1000;

/**
 * Accepts WebSocket connections and translates between them and the game.
 *
 * Needs the cookie plugin, because it reads the session of the visitor.
 */
export function registerGateway(app: FastifyInstance, options: GatewayOptions): void {
  const { grid, mirror, captureCell, addressLimits, addressOf } = options;
  const { heartbeatMs = 15_000, flushMs = 50 } = options;
  /** Connections of a crashed server stop counting after this time. */
  const connectionLifetimeMs = heartbeatMs * 2.5;
  const hub = new Hub({ getState: () => mirror.state });
  mirror.listen(hub);

  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_CLIENT_MESSAGE_BYTES,
    // Messages are short, and compression would cost memory per connection.
    perMessageDeflate: false,
    // A browser refuses a connection whose protocol was not confirmed, and
    // cannot tell why. Confirming any version lets us close with a reason.
    handleProtocols: (offered) => (offered.has(PROTOCOL) ? PROTOCOL : ([...offered][0] ?? false)),
  });
  /** Clients that answered since the last heartbeat. */
  const alive = new WeakSet<WebSocket>();
  /** Connections that count for the limit of their address. */
  const visitors = new Map<WebSocket, Visitor>();

  app.server.on('upgrade', (request, socket, head) => {
    const status = checkUpgrade(request);
    if (status) {
      refuse(socket, status);
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => {
      const visitor: Visitor = {
        id: randomUUID(),
        address: addressOf(request),
        player: readSessionFromHeader(app, request.headers.cookie),
      };
      accept(client, visitor).catch((error: unknown) => {
        app.log.error({ err: error }, 'Connection could not be accepted');
        client.close(CLOSE_CODES.restart);
      });
    });
  });

  async function accept(client: WebSocket, visitor: Visitor): Promise<void> {
    client.on('error', (error) => {
      // The library closes the connection itself, for example after a message
      // that is too large.
      app.log.debug({ err: error }, 'Connection error');
    });
    if (client.protocol !== PROTOCOL) {
      client.close(CLOSE_CODES.unsupportedProtocol, 'Reload the page');
      return;
    }
    alive.add(client);
    client.on('pong', () => alive.add(client));

    const subscriber = hub.add(client);
    const admitted = admit(client, visitor);
    client.on('close', () => {
      hub.remove(subscriber);
      void admitted.then(() => leave(client));
    });

    // Listen at once: messages that arrive during the checks would otherwise
    // be lost.
    const messages = new LocalBucket(MESSAGE_LIMIT);
    client.on('message', (data, isBinary) => {
      if (!messages.take()) {
        client.close(CLOSE_CODES.tooManyMessages, 'Too many messages');
        return;
      }
      const message = isBinary ? undefined : parse(data);
      if (!message) {
        client.close(CLOSE_CODES.invalidMessage, 'Invalid message');
        return;
      }
      void handle(message);
    });

    async function handle(message: ClientMessage): Promise<void> {
      if (!(await admitted)) return;
      if (message.type === 'capture') {
        const result = await captureCell(visitor.player, message.cell, visitor.address);
        send(client, { type: 'captureResult', requestId: message.requestId, result });
        return;
      }
      const regions = await regionsById();
      // The client can be gone by now, and nothing would remove it again.
      if (client.readyState !== client.OPEN) return;
      // A short request can cause a large answer, so the answer counts too.
      messages.take(hub.subscribe(subscriber, message, regions) / REGIONS_PER_MESSAGE);
    }

    if (!(await admitted)) {
      client.close(CLOSE_CODES.tooManyConnections, 'Too many connections');
      return;
    }
    await grid.load();
    send(client, { type: 'welcome', heartbeatMs });
  }

  /** Returns whether the address of a visitor may have another connection. */
  async function admit(client: WebSocket, visitor: Visitor): Promise<boolean> {
    try {
      const { address, id } = visitor;
      if (!(await addressLimits.openConnection(address, id, connectionLifetimeMs))) return false;
    } catch (error) {
      // Without Redis nobody can capture, but watching still works. Shutting
      // everyone out would only make the outage worse.
      app.log.warn({ err: error }, 'Connection limit could not be checked');
    }
    // Also if the client has left meanwhile. The close handler waits for this
    // function and then removes the entry.
    visitors.set(client, visitor);
    return true;
  }

  async function leave(client: WebSocket): Promise<void> {
    const visitor = visitors.get(client);
    if (!visitor) return;
    visitors.delete(client);
    // If this fails, the entry runs out by itself.
    await addressLimits.closeConnection(visitor.address, visitor.id).catch(() => undefined);
  }

  let regionMap: ReadonlyMap<string, Region> | undefined;
  async function regionsById(): Promise<ReadonlyMap<string, Region>> {
    regionMap ??= new Map((await grid.load()).regions.map((region) => [region.id, region]));
    return regionMap;
  }

  const flushTimer = setInterval(() => {
    hub.flush();
  }, flushMs);
  const heartbeatTimer = setInterval(() => {
    for (const client of sockets.clients) {
      // No answer to the last ping: the other side is gone without a goodbye,
      // for example because a phone lost its network.
      if (!alive.delete(client)) {
        client.terminate();
        continue;
      }
      client.ping();
      send(client, { type: 'heartbeat' });
    }
    addressLimits
      .renewConnections([...visitors.values()], connectionLifetimeMs)
      .catch((error: unknown) => {
        app.log.warn({ err: error }, 'Connections could not be renewed');
      });
  }, heartbeatMs);

  // Before Fastify closes the HTTP server, which waits for open connections.
  app.addHook('preClose', async () => {
    clearInterval(flushTimer);
    clearInterval(heartbeatTimer);
    for (const client of sockets.clients) client.close(CLOSE_CODES.restart, 'Server restart');
    const force = setTimeout(() => {
      for (const client of sockets.clients) client.terminate();
    }, CLOSE_TIMEOUT_MS);
    await new Promise<void>((resolve) => {
      sockets.close(() => {
        resolve();
      });
    });
    clearTimeout(force);
  });
}

/** Returns the HTTP status for a request that must be refused. */
function checkUpgrade(request: IncomingMessage): 403 | 404 | undefined {
  const path = request.url?.split('?')[0];
  if (path !== LIVE_PATH) return 404;

  // Browsers send cookies with WebSocket requests from every website, and the
  // same-origin policy does not apply. Without this check, another site could
  // play in the name of its visitors. Programs that are not browsers send no
  // Origin, and could write anything into it anyway.
  const { origin, host } = request.headers;
  if (origin !== undefined && (!URL.canParse(origin) || new URL(origin).host !== host)) return 403;
  return undefined;
}

function refuse(socket: Duplex, status: 403 | 404): void {
  const text = status === 403 ? 'Forbidden' : 'Not Found';
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function parse(data: RawData): ClientMessage | undefined {
  try {
    // With the default settings the library delivers every message as a Buffer.
    return clientMessageSchema.safeParse(JSON.parse((data as Buffer).toString('utf8'))).data;
  } catch {
    return undefined;
  }
}

function send(client: WebSocket, message: ServerMessage): void {
  if (client.readyState === client.OPEN) client.send(JSON.stringify(message));
}
