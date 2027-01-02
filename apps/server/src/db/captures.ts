import type { CaptureEvent, GameState } from '../game/game-store.ts';
import type { Database } from './database.ts';

/** Returns the number of the last stored capture, or 0. */
export async function readLastSeq(db: Database, matchId: number): Promise<number> {
  const result = await db.query<{ seq: string }>(
    'SELECT coalesce(max(seq), 0) AS seq FROM captures WHERE match_id = $1',
    [matchId],
  );
  return Number(result.rows[0]?.seq);
}

/** Outcome of {@link saveCaptures}. */
export type SaveResult = 'saved' | 'diverged';

/**
 * Stores captures of one match, in order and without gaps.
 *
 * Captures that are already stored are skipped. That happens when the server
 * stopped after storing them and before deleting them from Redis.
 *
 * @param events - Captures with increasing numbers. Must not be empty.
 * @returns `diverged` when the events contradict the stored history and
 * nothing was written. Redis then lost some captures in a crash and gave their
 * numbers to new ones, or the events do not continue the history.
 */
export async function saveCaptures(
  db: Database,
  cityId: number,
  matchId: number,
  events: readonly CaptureEvent[],
): Promise<SaveResult> {
  const lastSeq = await readLastSeq(db, matchId);
  const repeated = events.filter((event) => event.seq <= lastSeq);
  const fresh = events.filter((event) => event.seq > lastSeq);

  const inOrder = fresh.every((event, index) => event.seq === lastSeq + 1 + index);
  const sameMatch = events.every((event) => event.matchId === matchId);
  if (!inOrder || !sameMatch) return 'diverged';

  if (repeated.length > 0) {
    const result = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM unnest($3::bigint[], $4::int[], $5::uuid[], $6::double precision[])
              AS e (seq, cell, player_id, captured_at)
         JOIN cells ON cells.city_id = $1 AND cells.ordinal = e.cell
         JOIN captures c ON c.match_id = $2 AND c.seq = e.seq
                        AND c.cell_id = cells.id
                        AND c.player_id = e.player_id
                        AND c.captured_at = to_timestamp(e.captured_at / 1000)`,
      [
        cityId,
        matchId,
        repeated.map((event) => event.seq),
        repeated.map((event) => event.cell),
        repeated.map((event) => event.playerId),
        repeated.map((event) => event.capturedAt),
      ],
    );
    if (result.rows[0]?.count !== repeated.length) return 'diverged';
  }

  if (fresh.length > 0) {
    const result = await db.query(
      `INSERT INTO captures
              (match_id, seq, cell_id, player_id, team_id, previous_team_id, captured_at)
       SELECT $2, e.seq, cells.id, e.player_id, e.team_id, nullif(e.previous, 0),
              to_timestamp(e.captured_at / 1000)
         FROM unnest($3::bigint[], $4::int[], $5::uuid[], $6::smallint[], $7::smallint[],
                     $8::double precision[])
              AS e (seq, cell, player_id, team_id, previous, captured_at)
         JOIN cells ON cells.city_id = $1 AND cells.ordinal = e.cell`,
      [
        cityId,
        matchId,
        fresh.map((event) => event.seq),
        fresh.map((event) => event.cell),
        fresh.map((event) => event.playerId),
        fresh.map((event) => event.teamId),
        fresh.map((event) => event.previousTeamId),
        fresh.map((event) => event.capturedAt),
      ],
    );
    if (result.rowCount !== fresh.length) {
      throw new Error(`Stored ${result.rowCount ?? 0} of ${fresh.length} captures`);
    }
  }
  return 'saved';
}

/** Reads the current owner of every cell from the history of a match. */
export async function readCurrentCells(
  db: Database,
  cityId: number,
  matchId: number,
): Promise<Pick<GameState, 'cellCount' | 'cells'>> {
  const count = await db.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM cells WHERE city_id = $1',
    [cityId],
  );
  // One index lookup per cell. The time depends on the size of the city and
  // not on the length of the history.
  const result = await db.query<GameState['cells'][number]>(
    `SELECT cells.ordinal AS cell, latest.team_id AS "teamId", latest.player_id AS "playerId"
       FROM cells
      CROSS JOIN LATERAL (
              SELECT team_id, player_id
                FROM captures
               WHERE match_id = $2 AND cell_id = cells.id
               ORDER BY seq DESC
               LIMIT 1
            ) AS latest
      WHERE cells.city_id = $1`,
    [cityId, matchId],
  );
  return { cellCount: count.rows[0]?.count ?? 0, cells: result.rows };
}
