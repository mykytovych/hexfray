import { defineConfig } from 'vitest/config';

// Tests import workspace packages from source, so they never need a build.
const resolve = { conditions: ['hexfray-source'] };
const ssr = { resolve };

const unitProject = (name: string, root: string) => ({
  resolve,
  ssr,
  test: {
    name: `unit:${name}`,
    root,
    include: ['{src,test}/**/*.test.{ts,tsx}'],
    exclude: ['**/*.integration.test.ts'],
  },
});

export default defineConfig({
  test: {
    projects: [
      unitProject('shared', 'packages/shared'),
      unitProject('server', 'apps/server'),
      unitProject('web', 'apps/web'),
      {
        resolve,
        ssr,
        test: {
          // Needs the Docker Compose services to be running.
          name: 'integration:server',
          root: 'apps/server',
          include: ['test/**/*.integration.test.ts'],
        },
      },
    ],
  },
});
