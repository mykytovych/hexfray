import type { DependencyStatus, Readiness } from '@hexfray/shared';

/** Resolves when the dependency answers and rejects when it does not. */
export type Probe = () => Promise<unknown>;

/** One probe for each dependency the server needs. */
export type Probes = Record<keyof Readiness['checks'], Probe>;

async function runProbe(probe: Probe, timeoutMs: number): Promise<DependencyStatus> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`No answer within ${timeoutMs} ms`));
    }, timeoutMs);
  });
  try {
    await Promise.race([probe(), timeout]);
    return 'up';
  } catch {
    return 'down';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks all dependencies at the same time.
 *
 * @param probes - Probes to run.
 * @param timeoutMs - How long to wait for each one. A hanging dependency must
 * not hang the endpoint, or a load balancer could not tell that it is down.
 */
export async function checkReadiness(probes: Probes, timeoutMs = 1000): Promise<Readiness> {
  const [postgres, redis] = await Promise.all([
    runProbe(probes.postgres, timeoutMs),
    runProbe(probes.redis, timeoutMs),
  ]);
  const ready = postgres === 'up' && redis === 'up';
  return { status: ready ? 'ready' : 'unavailable', checks: { postgres, redis } };
}
