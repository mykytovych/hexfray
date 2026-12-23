import { z } from 'zod';

const configSchema = z.object({
  // Not plain HOST and PORT: `pnpm dev` runs the server and Vite in one
  // environment, and tools set PORT when they mean the web page.
  SERVER_HOST: z.string().default('127.0.0.1'),
  SERVER_PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
});

/** Validated server settings. */
export type Config = z.infer<typeof configSchema>;

/**
 * Reads the server settings from environment variables.
 *
 * @param env - Environment to read, usually `process.env`.
 * @throws Error that lists every invalid variable, without echoing the values
 * because connection strings contain passwords.
 */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  ${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
  }
  return result.data;
}
