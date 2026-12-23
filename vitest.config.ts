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
  },
});

export default defineConfig({
  test: {
    projects: [
      unitProject('shared', 'packages/shared'),
      unitProject('server', 'apps/server'),
      unitProject('web', 'apps/web'),
    ],
  },
});
