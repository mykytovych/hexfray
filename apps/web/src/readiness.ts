import { readinessSchema, type Readiness } from '@hexfray/shared';

/**
 * Asks the server whether it and its dependencies are available.
 *
 * @throws When the server cannot be reached or sends an unexpected response.
 */
export async function fetchReadiness(signal?: AbortSignal): Promise<Readiness> {
  const response = await fetch('/api/ready', signal ? { signal } : {});
  // 503 still carries a valid body that names the dependency that is down.
  if (!response.ok && response.status !== 503) {
    throw new Error(`Unexpected status ${response.status}`);
  }
  return readinessSchema.parse(await response.json());
}
