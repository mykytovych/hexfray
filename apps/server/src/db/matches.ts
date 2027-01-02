import type { Database } from './database.ts';

/** Returns the running match of a city and starts the first one if needed. */
export async function ensureActiveMatch(db: Database, cityId: number): Promise<number> {
  const find = async () => {
    const result = await db.query<{ id: number }>(
      'SELECT id FROM matches WHERE city_id = $1 AND ended_at IS NULL',
      [cityId],
    );
    return result.rows[0]?.id;
  };
  const running = await find();
  if (running !== undefined) return running;

  // Another server may start one at the same moment. The unique index lets
  // only one of them succeed, and both then find the same match.
  await db.query('INSERT INTO matches (city_id) VALUES ($1) ON CONFLICT DO NOTHING', [cityId]);
  const started = await find();
  if (started === undefined) throw new Error('The match ended right after it started');
  return started;
}

/**
 * Ends the running match of a city and starts a new one.
 *
 * @returns Id of the new match.
 */
export async function startNewMatch(db: Database, cityId: number): Promise<number> {
  // A server may notice the gap first and start the next match itself. That is
  // fine, because ensureActiveMatch then returns the same one.
  await db.query(
    'UPDATE matches SET ended_at = greatest(now(), started_at) WHERE city_id = $1 AND ended_at IS NULL',
    [cityId],
  );
  return ensureActiveMatch(db, cityId);
}
