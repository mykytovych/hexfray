import { randomUUID } from 'node:crypto';
import type { Player, Team } from '@hexfray/shared';
import type { Database } from './database.ts';

/** Returns all teams in a fixed order. */
export async function listTeams(db: Database): Promise<Team[]> {
  const result = await db.query<Team>('SELECT id, name, color FROM teams ORDER BY id');
  return result.rows;
}

/**
 * Creates a player.
 *
 * @returns `undefined` when the team does not exist.
 */
export async function createPlayer(
  db: Database,
  nickname: string,
  teamId: number,
): Promise<Player | undefined> {
  const id = randomUUID();
  const result = await db.query(
    `INSERT INTO players (id, nickname, team_id)
     SELECT $1, $2, teams.id FROM teams WHERE teams.id = $3`,
    [id, nickname, teamId],
  );
  return result.rowCount === 1 ? { id, nickname, teamId } : undefined;
}
