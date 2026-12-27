import type { Readiness } from '@hexfray/shared';
import { useEffect, useState } from 'react';
import { fetchReadiness } from './readiness.ts';

type ServerState = Readiness | 'loading' | 'unreachable';

/** Placeholder page that shows whether the whole stack is connected. */
export function App() {
  const [server, setServer] = useState<ServerState>('loading');

  useEffect(() => {
    const controller = new AbortController();
    fetchReadiness(controller.signal).then(setServer, () => {
      if (!controller.signal.aborted) setServer('unreachable');
    });
    return () => {
      controller.abort();
    };
  }, []);

  return (
    <main>
      <h1>Hexfray</h1>
      <p>A real-time territory war on a real city map.</p>
      <h2>Server status</h2>
      {typeof server === 'string' ? (
        <p>{server === 'loading' ? 'Checking…' : 'The server cannot be reached.'}</p>
      ) : (
        <ul>
          <li>PostgreSQL: {server.checks.postgres}</li>
          <li>Redis: {server.checks.redis}</li>
        </ul>
      )}
    </main>
  );
}
