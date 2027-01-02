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
import type { CaptureCell } from '../game/capture-cell.ts';
import type { CityGrid } from '../game/city-grid.ts';
import type { CityMirror } from '../game/city-mirror.ts';
import { readSessionFromHeader } from '../session.ts';
import { Hub } from './hub.ts';

/** Options for {@link registerGateway}. */
export interface GatewayOptions {
  readonly grid: CityGrid;
  readonly mirror: CityMirror;
  readonly captureCell: CaptureCell;
  readonly addressOf: AddressReader;
  /** Pause between two heartbeats. */
  readonly heartbeatMs?: number;
  /** How long changes are collected before they are sent together. */
  readonly flushMs?: number;
}

/** How long clients may take to answer when the server closes connections. */
const CLOSE_TIMEOUT_MS = 1000;

/**
 * Accepts WebSocket connections and translates between them and the game.
 *
 * Needs the cookie plugin, because it reads the session of the visitor.
 */
export function registerGateway(app: FastifyInstance, options: GatewayOptions): void {
  const { grid, mirror, captureCell, addressOf, heartbeatMs = 15_000, flushMs = 50 } = options;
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

  app.server.on('upgrade', (request, socket, head) => {
    const status = checkUpgrade(request);
    if (status) {
      refuse(socket, status);
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => {
      const player = readSessionFromHeader(app, request.headers.cookie);
      accept(client, player, addressOf(request)).catch((error: unknown) => {
        app.log.error({ err: error }, 'Connection could not be accepted');
        client.close(CLOSE_CODES.restart);
      });
    });
  });

  async function accept(
    client: WebSocket,
    player: Player | undefined,
    address: string,
  ): Promise<void> {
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
    client.on('close', () => {
      hub.remove(subscriber);
    });

    // Listen at once: messages that arrive while the grid is loading would
    // otherwise be lost.
    const ready = grid.load();
    client.on('message', (data, isBinary) => {
      const message = isBinary ? undefined : parse(data);
      if (!message) {
        client.close(CLOSE_CODES.invalidMessage, 'Invalid message');
        return;
      }
      void handle(message);
    });

    async function handle(message: ClientMessage): Promise<void> {
      if (message.type === 'capture') {
        const result = await captureCell(player, message.cell, address);
        send(client, { type: 'captureResult', requestId: message.requestId, result });
        return;
      }
      const regions = await regionsById();
      // The client can be gone by now, and nothing would remove it again.
      if (client.readyState === client.OPEN) hub.subscribe(subscriber, message, regions);
    }

    await ready;
    send(client, { type: 'welcome', heartbeatMs });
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
