import { readFileSync } from 'node:fs';
import { createClient, defineScript, RESP_TYPES, type CommandParser } from 'redis';

/** Reads a script from the `lua` folder. */
const readScript = (name: string) =>
  readFileSync(new URL(`../../lua/${name}.lua`, import.meta.url), 'utf8');

// Redis scripts cannot load other files, so shared functions are put in front.
const withBucket = (name: string) => `${readScript('lib/bucket')}\n${readScript(name)}`;

// None of the scripts changes its reply. The casts only tell the compiler what
// Redis returns.

const captureScript = defineScript({
  SCRIPT: withBucket('capture'),
  NUMBER_OF_KEYS: 9,
  parseCommand(parser: CommandParser, keys: string[], args: string[]) {
    parser.pushKeys(keys);
    parser.push(...args);
  },
  transformReply: undefined as unknown as () => [
    status: string,
    detail: string | number,
    waitMs?: number,
  ],
});

const readCityScript = defineScript({
  SCRIPT: readScript('read-city'),
  NUMBER_OF_KEYS: 3,
  IS_READ_ONLY: true,
  parseCommand(parser: CommandParser, keys: string[]) {
    parser.pushKeys(keys);
  },
  transformReply: undefined as unknown as () => unknown,
});

const takeTokenScript = defineScript({
  SCRIPT: withBucket('take-token'),
  NUMBER_OF_KEYS: 1,
  parseCommand(parser: CommandParser, key: string, capacity: number, refillMs: number) {
    parser.pushKey(key);
    parser.push(`${capacity}`, `${refillMs}`);
  },
  transformReply: undefined as unknown as () => number,
});

const openConnectionScript = defineScript({
  SCRIPT: withBucket('open-connection'),
  NUMBER_OF_KEYS: 1,
  parseCommand(
    parser: CommandParser,
    key: string,
    id: string,
    maximum: number,
    lifetimeMs: number,
  ) {
    parser.pushKey(key);
    parser.push(id, `${maximum}`, `${lifetimeMs}`);
  },
  transformReply: undefined as unknown as () => number,
});

const renewConnectionsScript = defineScript({
  SCRIPT: withBucket('renew-connections'),
  // Without a fixed number, the number of keys is part of the command.
  parseCommand(parser: CommandParser, keys: string[], ids: string[], lifetimeMs: number) {
    parser.pushKeysLength(keys);
    parser.push(`${lifetimeMs}`, ...ids);
  },
  transformReply: undefined as unknown as () => null,
});

/** Creates a Redis client that knows the scripts of the game. */
export function createRedisClient(url: string) {
  return createClient({
    url,
    // Without the offline queue, commands fail at once while Redis is down
    // instead of piling up in memory until it returns.
    disableOfflineQueue: true,
    scripts: {
      captureCell: captureScript,
      readCity: readCityScript,
      takeToken: takeTokenScript,
      openConnection: openConnectionScript,
      renewConnections: renewConnectionsScript,
    },
  });
}

/** Redis client with the scripts of the game. */
export type GameRedis = ReturnType<typeof createRedisClient>;

/** Reply of `read-city.lua` to a client that reads values as bytes. */
export type ReadCityReply =
  [epoch: Buffer, seq: number, owners: Buffer, regionSeqs: Buffer[]] | null;

/** Returns a view of the client that reads values as bytes instead of text. */
export function withBinaryReplies(redis: GameRedis) {
  return redis.withTypeMapping({ [RESP_TYPES.BLOB_STRING]: Buffer });
}
