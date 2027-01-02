# Captures and consistency

How a click becomes a capture, where it is stored, and what happens when Redis
or PostgreSQL fails.

## Who stores what

| Data                                | Redis                 | PostgreSQL            |
| ----------------------------------- | --------------------- | --------------------- |
| Who owns each cell now, and scores  | yes, used by the game | can be calculated     |
| Every capture since the match began | only the newest ones  | yes, the full history |
| Players, teams, matches, the grid   | no                    | yes                   |

Redis answers quickly and PostgreSQL remembers reliably. If they disagree,
**PostgreSQL is right** and Redis is rebuilt.

Sessions are in neither of them. The signed cookie holds the player, so every
server can check it alone.

## A capture

1. The server reads the player from the cookie and checks that the cell belongs
   to the city.
2. It runs [`capture.lua`](../apps/server/lua/capture.lua) in Redis. The script
   checks the owner, gives the capture the next number, updates owner and
   scores, and appends the capture to a stream.
3. The player gets the answer.
4. Up to 0.2 seconds later, the keeper copies the stream to PostgreSQL in
   batches and removes what it has stored.

### Why a script

Without one, the server would read the owner, decide, and then write. Two
servers could read the same old owner at the same moment, and both would count
the cell for their team. Redis runs a script without doing anything else in
between, so the second click sees the result of the first.

A [test](../apps/server/test/game-store.integration.test.ts) lets 8 connections
send 4,000 captures for 50 cells and then compares scores and owners.

### One byte per cell

Cells are numbered from 0, and the owners are one string with one byte per cell.
Kyiv needs 58 KB, and reading the whole map is a single `GET`. The cells are
numbered in H3 order, so the cells of a region are next to each other.

## The keeper

Every server runs a
[keeper](../apps/server/src/game/match-keeper.ts), but only one works at a time:
the one that holds an
[advisory lock](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS)
in PostgreSQL. If its connection ends, PostgreSQL releases the lock and the
keeper of another server takes over.

A single writer stores captures in order. The history is therefore always
complete up to some number, without gaps, which makes it safe to rebuild from.

### Rebuilding Redis

The keeper rebuilds Redis when

- Redis has no state,
- Redis and PostgreSQL disagree about the last number,
- a capture in Redis has the same number as a different one in PostgreSQL, or
- a new match has started.

It reads the latest capture of each cell, calculates the scores and replaces
everything in one transaction. Until then, captures are refused. Each rebuild
creates a new random `epoch`, which tells clients that older numbers no longer
count.

Three ways to find the latest capture of each of the 58,117 cells, measured
once each with one million captures on an Intel Core i5-10300H:

| Query                                     | Time   | Grows with the history |
| ----------------------------------------- | ------ | ---------------------- |
| `DISTINCT ON` without an extra index      | 384 ms | yes                    |
| `DISTINCT ON` with an index               | 201 ms | yes                    |
| **One index lookup per cell** (`LATERAL`) | 137 ms | barely                 |

The index costs 30 MB per million captures, and storing a batch of 20,000 took
317 ms instead of 279 ms.

## When something fails

| Failure                          | Players notice                                    | What is lost                                           |
| -------------------------------- | ------------------------------------------------- | ------------------------------------------------------ |
| PostgreSQL is down               | Nobody new can join; captures continue            | Nothing. Captures wait in Redis, up to 100,000         |
| PostgreSQL stays down for longer | Captures are refused at 100,000 waiting           | Nothing                                                |
| Redis restarts                   | Captures and joining are refused until it is back | Up to about 1 second of captures                       |
| Redis loses all data             | Captures are refused during the rebuild           | Captures that were not stored yet, usually under 0.2 s |
| A server stops                   | Its players have to reconnect                     | Nothing. Another keeper continues                      |
| Both lose their disks            | The match is gone                                 | Everything since the last backup                       |

If PostgreSQL is down **and** Redis loses its data, all waiting captures are
lost. Waiting for PostgreSQL before answering would prevent this, but every
click would become slower and captures would stop whenever PostgreSQL does.

### Why a Redis crash needs special care

Redis writes its log to disk once per second. After a crash it can come back
slightly older: PostgreSQL has capture 110, but Redis continues at 106. New
captures would then get numbers that already exist. Simply skipping known
numbers would silently drop them.

The keeper compares the content of such captures. If they differ, it discards
the state of Redis and rebuilds it.

## Try it

While `pnpm dev` is running:

```sh
docker compose stop postgres    # captures continue
docker compose start postgres   # and are stored now
docker compose kill redis       # captures are refused
docker compose start redis      # and work again
```

`pnpm match:new` ends the match and empties the map. The history of the old
match stays in PostgreSQL.
