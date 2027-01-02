import { useEffect, useState } from 'react';
import { fetchCity, fetchPlayer, fetchTeams } from './api.ts';
import { Game, type GameData } from './Game.tsx';

async function loadGame(signal: AbortSignal): Promise<GameData> {
  const [city, teams, player] = await Promise.all([
    fetchCity(signal),
    fetchTeams(signal),
    fetchPlayer(signal),
  ]);
  return { city, teams, player };
}

/** Loads the game and shows it. */
export function App() {
  const [data, setData] = useState<GameData | 'loading' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    loadGame(controller.signal).then(setData, (error: unknown) => {
      if (controller.signal.aborted) return;
      console.error(error);
      setData('failed');
    });
    return () => {
      controller.abort();
    };
  }, [attempt]);

  if (data === 'loading') return <p className="message">Loading the city…</p>;
  if (data === 'failed') {
    return (
      <div className="message" role="alert">
        <p>The game could not be loaded.</p>
        <button
          type="button"
          onClick={() => {
            setData('loading');
            setAttempt(attempt + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  }
  return <Game data={data} />;
}
