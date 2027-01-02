# Rate limits

What stops a script from capturing the whole city, and why ordinary players
should not notice it.

## The limits

| What                        | Per        | Limit                                  | When exceeded                    |
| --------------------------- | ---------- | -------------------------------------- | -------------------------------- |
| Time between captures       | Player     | 1 second                               | `limited`, with the time to wait |
| Captures                    | Player     | 10 in a row, then one every 3 seconds  | `limited`, with the time to wait |
| Captures                    | Address    | 60 in a row, then 5 per second         | `limited`, with the time to wait |
| New players                 | Address    | 20 in a row, then one every 10 seconds | HTTP 429 with `Retry-After`      |
| Open connections            | Address    | 20                                     | Closed with code 4429            |
| WebSocket messages          | Connection | 60 in a row, then 20 per second        | Closed with code 4430            |
| Size of a WebSocket message | Connection | 16 KB                                  | Closed with code 1009            |
| Size of an HTTP request     | Request    | 4 KB                                   | HTTP 413                         |

The limits for players and addresses count on all servers together. They can be
changed with the `LIMIT_…` settings in [`.env.example`](../.env.example).

The server decides. The countdown in the browser only explains the decision and
saves requests that would be refused.

### Why so many

Each limit closes a way around another one:

- With a limit per **player** only, a script would join again for every 10
  captures. New players are therefore limited per address.
- With a limit per **address** only, one person could use up the captures of a
  whole school that shares one address.
- Limits on **captures** do not stop a flood of rejected requests, because only
  successful captures count. The limit on messages does.

## Token bucket

Each player has a bucket with up to 10 tokens. A capture takes one, and every 3
seconds a new one appears until the bucket is full.

This fits the way people play: they look around, then click several cells
quickly. A fixed limit such as "20 per minute" would either stop them in the
middle or allow 40 captures around the change of the minute.

Nothing runs in the background. Redis stores the number of tokens and the time
of the last change, and the [script](../apps/server/lua/lib/bucket.lua)
calculates the rest:

```text
tokens now = min(capacity, tokens then + time passed / time per token)
```

A full bucket is the same as no bucket, so Redis deletes it after that time.
Quiet players cost no memory.

### In the same step as the capture

The check is part of [`capture.lua`](../apps/server/lua/capture.lua). With two
separate commands, 200 requests at the same moment could all see the last free
token before any of them takes it. A
[test](../apps/server/test/rate-limits.integration.test.ts) sends 200 captures
at once to two servers, and exactly 10 succeed.

## Counting connections

A counter that goes up and down is wrong forever after a server crashes, because
nobody counts its connections down. Redis therefore stores every connection with
an end time 37.5 seconds ahead, and its server renews it every 15 seconds. The
connections of a crashed server simply run out.

## Who is an address

**IPv6:** a home gets at least 2^64 addresses. Limits therefore count the first
64 bits, which belong to one customer.

**Reverse proxies:** all connections come from the proxy, and the real address is
in the `X-Forwarded-For` header. Anyone can send this header, so it only counts
if it comes from a proxy listed in `TRUSTED_PROXIES`.

> Set `TRUSTED_PROXIES` when the server runs behind a proxy. Without it, all
> players share the limits of one address. Never list addresses that others can
> connect from, because they could then invent a new address for every request.

Redis stores addresses only as part of these limits. They disappear after a few
minutes at most.

## When Redis is down

- **Captures and joining** are refused.
- **Watching** stays possible, also for new connections, and the limit on
  connections is not checked. Shutting everyone out would only make the outage
  worse.

## What this does not stop

- **Many addresses.** Somebody with a botnet or a list of proxies gets the limits
  once per address. Only accounts or a CAPTCHA would help, and both make joining
  harder for everyone.
- **Network floods.** They have to be stopped before they reach the server, by
  the hosting provider or a service in front of it.
- **Map tiles.** `GET` requests have no limit here. A reverse proxy can cache and
  limit them better.

## An attack

One local server with these limits, and a script that joins 200 times, opens 200
connections and sends about 18 captures per second on each of them:

| Attempt                        | Allowed             | Result |
| ------------------------------ | ------------------- | ------ |
| 200 new players                | 20                  | 20     |
| 200 connections                | 20                  | 20     |
| 6,869 captures in 21.7 seconds | 60 + 21.7 × 5 = 168 | 168    |

During the attack, a player with another address captured 7 cells and got every
answer within 10 ms.
