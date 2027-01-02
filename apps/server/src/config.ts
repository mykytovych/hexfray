import { z } from 'zod';
import { DEFAULT_LIMITS, type Limits } from './game/limits.ts';

/** A limit that can be changed, for example for load tests from one computer. */
const limit = (standard: number, minimum = 1) =>
  z.coerce.number().int().min(minimum).default(standard);

const configSchema = z.object({
  // Not plain HOST and PORT: `pnpm dev` runs the server and Vite in one
  // environment, and tools set PORT when they mean the web page.
  SERVER_HOST: z.string().default('127.0.0.1'),
  SERVER_PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  CITY_SLUG: z.string().default('kyiv'),
  // Signs session cookies. Anyone who knows it can pretend to be any player.
  SESSION_SECRET: z.string().min(32),
  // Reverse proxies whose X-Forwarded-For header is believed, separated by commas.
  TRUSTED_PROXIES: z
    .string()
    .default('')
    .transform((list) =>
      list
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== ''),
    ),
  LIMIT_CAPTURE_COOLDOWN_MS: limit(DEFAULT_LIMITS.captureCooldownMs, 0),
  LIMIT_PLAYER_CAPTURE_BURST: limit(DEFAULT_LIMITS.playerCaptures.burst),
  LIMIT_PLAYER_CAPTURE_REFILL_MS: limit(DEFAULT_LIMITS.playerCaptures.refillMs),
  LIMIT_ADDRESS_CAPTURE_BURST: limit(DEFAULT_LIMITS.addressCaptures.burst),
  LIMIT_ADDRESS_CAPTURE_REFILL_MS: limit(DEFAULT_LIMITS.addressCaptures.refillMs),
  LIMIT_ADDRESS_JOIN_BURST: limit(DEFAULT_LIMITS.addressJoins.burst),
  LIMIT_ADDRESS_JOIN_REFILL_MS: limit(DEFAULT_LIMITS.addressJoins.refillMs),
  LIMIT_ADDRESS_CONNECTIONS: limit(DEFAULT_LIMITS.addressConnections),
});

const databaseConfigSchema = configSchema.pick({ DATABASE_URL: true, CITY_SLUG: true });

/** Validated server settings. */
export type Config = z.infer<typeof configSchema>;

/** The settings that command line tools need, which only use PostgreSQL. */
export type DatabaseConfig = z.infer<typeof databaseConfigSchema>;

function parseEnv<T>(schema: z.ZodType<T>, env: NodeJS.ProcessEnv): T {
  const result = schema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
  }
  return result.data;
}

/**
 * Reads the server settings from environment variables.
 *
 * @param env - Environment to read, usually `process.env`.
 * @throws Error that lists every invalid variable, without echoing the values
 * because connection strings contain passwords.
 */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  return parseEnv(configSchema, env);
}

/**
 * Reads only the database settings, so that command line tools do not ask for
 * variables they never use.
 *
 * @param env - Environment to read, usually `process.env`.
 * @throws Error under the same conditions as {@link loadConfig}.
 */
export function loadDatabaseConfig(env: NodeJS.ProcessEnv): DatabaseConfig {
  return parseEnv(databaseConfigSchema, env);
}

/** Collects the limits from the settings. */
export function limitsFrom(config: Config): Limits {
  return {
    captureCooldownMs: config.LIMIT_CAPTURE_COOLDOWN_MS,
    playerCaptures: {
      burst: config.LIMIT_PLAYER_CAPTURE_BURST,
      refillMs: config.LIMIT_PLAYER_CAPTURE_REFILL_MS,
    },
    addressCaptures: {
      burst: config.LIMIT_ADDRESS_CAPTURE_BURST,
      refillMs: config.LIMIT_ADDRESS_CAPTURE_REFILL_MS,
    },
    addressJoins: {
      burst: config.LIMIT_ADDRESS_JOIN_BURST,
      refillMs: config.LIMIT_ADDRESS_JOIN_REFILL_MS,
    },
    addressConnections: config.LIMIT_ADDRESS_CONNECTIONS,
  };
}
