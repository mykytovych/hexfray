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

/** Creates a Redis client that knows the scripts of the game. */
export function createRedisClient(url: string) {
  return createClient({
    url,
    // Without the offline queue, commands fail at once while Redis is down
    // instead of piling up in memory until it returns.
    disableOfflineQueue: true,
    scripts: { captureCell: captureScript },
  });
}

/** Redis client with the scripts of the game. */
export type GameRedis = ReturnType<typeof createRedisClient>;

/** Returns a view of the client that reads values as bytes instead of text. */
export function withBinaryReplies(redis: GameRedis) {
  return redis.withTypeMapping({ [RESP_TYPES.BLOB_STRING]: Buffer });
}
