import {
  citySchema,
  sessionSchema,
  teamsSchema,
  type CityInfo,
  type Player,
  type Team,
} from '@hexfray/shared';

/** The server answered with an error status. */
export class ApiError extends Error {
  /** HTTP status code. */
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request(path: string, init: RequestInit): Promise<Response> {
  const response = await fetch(path, init);
  if (response.ok) return response;
  // The body explains the problem when it comes from our server. A proxy in
  // front of it may send something else.
  const body = (await response.json().catch(() => undefined)) as { error?: unknown } | undefined;
  const message = typeof body?.error === 'string' ? body.error : `Status ${response.status}`;
  throw new ApiError(response.status, message);
}

/** Loads the city that the server plays in. */
export async function fetchCity(signal: AbortSignal): Promise<CityInfo> {
  return citySchema.parse(await (await request('/api/city', { signal })).json());
}

/** Loads the teams that a player can join. */
export async function fetchTeams(signal: AbortSignal): Promise<Team[]> {
  return teamsSchema.parse(await (await request('/api/teams', { signal })).json());
}

/** Returns the current player, or `null` before joining. */
export async function fetchPlayer(signal: AbortSignal): Promise<Player | null> {
  return sessionSchema.parse(await (await request('/api/session', { signal })).json()).player;
}

/**
 * Joins a team. The server stores the player in a cookie.
 *
 * @throws ApiError with a message for the player when the name is not allowed.
 */
export async function join(nickname: string, teamId: number): Promise<Player> {
  const response = await request('/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nickname, teamId }),
  });
  const { player } = sessionSchema.parse(await response.json());
  if (!player) throw new Error('The server returned no player');
  return player;
}
