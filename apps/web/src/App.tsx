import type { CityInfo } from '@hexfray/shared';
import { useEffect, useState } from 'react';
import { fetchCity } from './city.ts';
import { CityMap } from './CityMap.tsx';

/** Loads the city and shows its map. */
export function App() {
  const [city, setCity] = useState<CityInfo | 'loading' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchCity(controller.signal).then(setCity, (error: unknown) => {
      if (controller.signal.aborted) return;
      console.error(error);
      setCity('failed');
    });
    return () => {
      controller.abort();
    };
  }, [attempt]);

  if (city === 'loading') return <p className="message">Loading the city…</p>;
  if (city === 'failed') {
    return (
      <div className="message" role="alert">
        <p>The city could not be loaded.</p>
        <button
          type="button"
          onClick={() => {
            setCity('loading');
            setAttempt(attempt + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  }
  return (
    <>
      <CityMap city={city} />
      <header className="title">
        <h1>Hexfray</h1>
        <p>{city.name}</p>
      </header>
    </>
  );
}
