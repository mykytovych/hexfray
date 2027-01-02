import { citySchema, type CityInfo } from '@hexfray/shared';

/**
 * Loads the city that the server plays in.
 *
 * @throws When the server cannot be reached or sends an unexpected response.
 */
export async function fetchCity(signal: AbortSignal): Promise<CityInfo> {
  const response = await fetch('/api/city', { signal });
  if (!response.ok) throw new Error(`Unexpected status ${response.status}`);
  return citySchema.parse(await response.json());
}
