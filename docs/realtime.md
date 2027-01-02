# Live updates

How a capture reaches the other players, and what happens when messages or
connections are lost.

## The way of a capture

```text
player ── capture ──▶ server 1 ── capture.lua ──▶ Redis
                                                    │ publish
                                    ┌───────────────┴───────────────┐
                                    ▼                               ▼
                                 server 1                        server 2
                                    │ delta, every 50 ms            │
                                    ▼                               ▼
                            clients that follow the region of the cell
```

1. The player sends `capture` over WebSocket.
2. The [Lua script](../apps/server/lua/capture.lua) in Redis accepts it, gives
   it a number and publishes it.
3. Every server receives the message and updates its copy of the city, the
   [mirror](../apps/server/src/game/city-mirror.ts).
4. Every server sends the change to its own clients that follow the region. The
   [hub](../apps/server/src/realtime/hub.ts) collects changes for 50 ms and
   sends them together.

The player who clicked sees the change in the same way as everyone else.

Servers keep nothing that another server would need. A client can connect to any
of them, and more servers can be added behind a load balancer.

## Messages

The [protocol](../packages/shared/src/protocol.ts) is defined once with Zod.
Both sides check every message they receive.

| Client to server | Meaning                                                 |
| ---------------- | ------------------------------------------------------- |
| `subscribe`      | The regions in view, and the last number known for each |
| `capture`        | Capture a cell. The answer repeats the `requestId`      |

| Server to client | Meaning                                                 |
| ---------------- | ------------------------------------------------------- |
| `welcome`        | The connection is ready                                 |
| `snapshot`       | All owners of some regions, one byte per cell in base64 |
| `delta`          | Changes of one region, with the numbers `from` and `to` |
| `captureResult`  | Whether a capture was accepted, or why not              |
| `heartbeat`      | The connection still works                              |

The version is part of the WebSocket subprotocol, `hexfray.v1`. A client with
another version is told to reload the page.

## Only what is in view

The city has 224 regions of up to 343 cells. `GET /api/city` lists them with
their bounds, and the client follows those on its screen plus a margin.

A snapshot of the whole city is 88 KB. Zoomed in, a few regions are enough.

## Numbers and epochs

Every capture has two numbers without gaps:

- one for the **match**, which servers use to notice lost messages, and
- one for its **region**, which clients use.

A client cannot use the number of the match. It only follows some regions, so it
would see gaps all the time without having missed anything.

Each delta says which numbers it covers:

| The client knows 7 and receives | Meaning                            | Reaction           |
| ------------------------------- | ---------------------------------- | ------------------ |
| `from: 7, to: 9`                | The next changes                   | Apply              |
| `from: 5, to: 7`                | Already included in the snapshot   | Ignore             |
| `from: 6, to: 9`                | Partly known, but still the latest | Apply              |
| `from: 8, to: 9`                | Number 8 is missing                | Request a snapshot |

The `epoch` changes when Redis is rebuilt or a new match starts. Numbers start
over, so the client forgets the old ones.

### Snapshot instead of missed events

After a reconnect the client sends its numbers, and the server answers only for
regions that have changed. It always sends their current state and never the
missed events. A region has at most 343 bytes of owners, so a list of events
would rarely be smaller, and the server would have to store it.

## When something is lost

| What is lost                              | Who notices                                                                  | Repair                          |
| ----------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------- |
| A message from Redis to a server          | The server: the next number does not follow, or a comparison every 5 seconds | Reads the city from Redis again |
| The connection between Redis and a server | The server, when it has reconnected                                          | Reads the city from Redis again |
| The connection between server and client  | The client: no heartbeat for 2.5 intervals                                   | Connects again                  |
| A client that vanished without a goodbye  | The server: no answer to a ping                                              | Ends the connection             |

Redis Pub/Sub delivers each message
[at most once](https://redis.io/docs/latest/develop/pubsub/#delivery-semantics)
and keeps no copies. The numbers make this safe.

### Connecting again

The client waits for a random time between 0 and a limit that starts at 1 second
and doubles with every failure, up to 30 seconds. The doubling protects a broken
server. The random part spreads the clients: after a restart all of them lose
their connection in the same moment.

### Slow clients

If a client reads more slowly than the server sends, the unsent data piles up in
the memory of the server. One slow phone could cost megabytes.

The hub therefore checks the unsent data of each client. Above 256 KB it sends
no more changes and only remembers which regions are outdated. When the client
has caught up, it gets their current state. A client that stays behind for 10
seconds is disconnected.

## Security

Browsers send cookies with a WebSocket request from **any** website, and the
same-origin policy does not prevent it. Another site could otherwise play in the
name of its visitors. The server compares the `Origin` header with its own host
and refuses others.

A reverse proxy must therefore pass on the original `Host` header.

[Rate limits](rate-limits.md) describes the limits on messages and connections.

## Latency

Time from sending `capture` until a client had the change. 300 captures, one
every 20 ms, on an Intel Core i5-10300H with everything on one computer and only
three clients:

| Received by                 | p50   | p95   |
| --------------------------- | ----- | ----- |
| The player, as an answer    | 5 ms  | 7 ms  |
| A client of the same server | 34 ms | 64 ms |
| A client of another server  | 33 ms | 64 ms |

Most of this is the 50 ms for collecting changes. Milestone 9 measures the
system under load.

## Try it with two servers

```sh
pnpm build
pnpm dev
```

In a second terminal, start another server. On Linux and macOS:

```sh
SERVER_PORT=3001 node --env-file=.env apps/server/dist/main.js
```

In PowerShell:

```powershell
$env:SERVER_PORT = '3001'; node --env-file=.env apps/server/dist/main.js
```

In a third terminal, start a client for it in the same way: set `SERVER_PORT` to
`3001` and run `pnpm --filter @hexfray/web preview`.

Open <http://localhost:5173> and <http://localhost:4173> next to each other and
capture a cell in one of them.
