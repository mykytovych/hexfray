import type { Player, Team } from '@hexfray/shared';
import { useState, type SubmitEvent } from 'react';
import { ApiError, join } from './api.ts';

/** Properties of {@link JoinForm}. */
export interface JoinFormProps {
  readonly teams: readonly Team[];
  readonly onJoined: (player: Player) => void;
}

/** Asks a visitor for a nickname and a team. */
export function JoinForm({ teams, onJoined }: JoinFormProps) {
  const [nickname, setNickname] = useState('');
  const [teamId, setTeamId] = useState<number>();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string>();

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (teamId === undefined) return;
    setPending(true);
    setProblem(undefined);
    try {
      onJoined(await join(nickname, teamId));
    } catch (error) {
      const explained = error instanceof ApiError && [400, 429].includes(error.status);
      setProblem(explained ? error.message : 'Joining failed. Try again in a moment.');
      setPending(false);
    }
  }

  return (
    <form
      className="panel join"
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <h2>Join the game</h2>
      <label>
        Nickname
        <input
          value={nickname}
          onChange={(event) => {
            setNickname(event.target.value);
          }}
          required
          minLength={2}
          maxLength={20}
          autoComplete="nickname"
        />
      </label>
      <fieldset>
        <legend>Team</legend>
        {teams.map((team) => (
          <label key={team.id} className="team">
            <input
              type="radio"
              name="team"
              required
              checked={teamId === team.id}
              onChange={() => {
                setTeamId(team.id);
              }}
            />
            <span className="swatch" style={{ background: team.color }} />
            {team.name}
          </label>
        ))}
      </fieldset>
      {problem && <p role="alert">{problem}</p>}
      <button type="submit" disabled={pending}>
        Join
      </button>
    </form>
  );
}
