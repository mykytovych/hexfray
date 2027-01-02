import { readFileSync } from 'node:fs';
import { createClient, defineScript, RESP_TYPES, type CommandParser } from 'redis';

const captureScript = defineScript({
  SCRIPT: readFileSync(new URL('../../lua/capture.lua', import.meta.url), 'utf8'),
  NUMBER_OF_KEYS: 7,
  parseCommand(parser: CommandParser, keys: string[], args: string[]) {
    parser.pushKeys(keys);
    parser.push(...args);
  },
  transformReply: undefined as unknown as () => [status: string, detail: string | number],
});

const readCityScript = defineScript({
  SCRIPT: readFileSync(new URL('../../lua/read-city.lua', import.meta.url), 'utf8'),
  NUMBER_OF_KEYS: 3,
  IS_READ_ONLY: true,
  parseCommand(parser: CommandParser, keys: string[]) {
    parser.pushKeys(keys);
  },
  transformReply: undefined as unknown as () => unknown,
});

/** Creates a Redis client that knows the scripts of the game. */
export function createRedisClient(url: string) {
  return createClient({
    url,
    // Without the offline queue, commands fail at once while Redis is down
    // instead of piling up in memory until it returns.
    disableOfflineQueue: true,
    scripts: { captureCell: captureScript, readCity: readCityScript },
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
