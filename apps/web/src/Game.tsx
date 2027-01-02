import { LIVE_PATH, type CityInfo, type Player, type Team } from '@hexfray/shared';
import { useEffect, useRef, useState } from 'react';
import { CityMap } from './CityMap.tsx';
import { Cooldown } from './Cooldown.tsx';
import { useCountdown } from './countdown.ts';
import { JoinForm } from './JoinForm.tsx';
import { LiveClient, type LiveStatus } from './live-client.ts';
import type { MapController } from './map-controller.ts';
import { regionsInView } from './regions.ts';

const REJECTIONS = {
  already_owned: 'Your team already holds this cell.',
  unknown_cell: 'This cell is not part of the city.',
  not_joined: 'Join a team to capture cells.',
  unavailable: 'Captures are paused. Try again in a moment.',
} as const;

const CONNECTION_PROBLEMS: Partial<Record<LiveStatus, string>> = {
  offline: 'Connection lost. Connecting again…',
  crowded: 'Your network has too many open connections. Close other tabs of the game.',
  outdated: 'There is a new version. Reload the page to continue.',
};

/** Everything the game needs before it can start. */
export interface GameData {
  readonly city: CityInfo;
  readonly teams: readonly Team[];
  readonly player: Player | null;
}

/** Connects the live updates of a city to its map. */
function createLiveClient(
  city: CityInfo,
  map: MapController,
  onStatus: (status: LiveStatus) => void,
): LiveClient {
  const firstCells = new Map(city.regions.map((region) => [region.id, region.first]));
  const client = new LiveClient({
    url: `${window.location.origin.replace(/^http/, 'ws')}${LIVE_PATH}`,
    onRegion: (id, owners) => {
      const first = firstCells.get(id);
      if (first === undefined) return;
      owners.forEach((team, index) => {
        map.setOwner(first + index, team);
      });
    },
    onChanges: (changes) => {
      for (const [cell, team] of changes) map.setOwner(cell, team);
    },
    onStatus,
  });
  client.follow(regionsInView(city, map.getBounds()));
  return client;
}

/** The map with the controls around it. */
export function Game({ data }: { readonly data: GameData }) {
  const { city, teams } = data;
  const [player, setPlayer] = useState(data.player);
  const [message, setMessage] = useState<string>();
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [map, setMap] = useState<MapController>();
  const [cooldown, startCooldown] = useCountdown();
  const [cooldownLength, setCooldownLength] = useState(1);
  const live = useRef<LiveClient>(null);
  const team = teams.find(({ id }) => id === player?.teamId);

  useEffect(() => {
    if (!map) return;
    const client = createLiveClient(city, map, setStatus);
    live.current = client;
    client.connect();
    return () => {
      client.close();
      live.current = null;
    };
  }, [city, map]);

  async function capture(cell: number) {
    if (!player) {
      setMessage(REJECTIONS.not_joined);
      return;
    }
    // The page already says that there is no connection.
    if (status !== 'online' || cooldown > 0) return;
    try {
      // The map changes with the live update that follows, as for everyone.
      const result = await live.current?.capture(cell);
      if (result?.status === 'rejected') {
        setMessage(REJECTIONS[result.reason]);
        if (result.reason === 'not_joined') setPlayer(null);
        return;
      }
      // The server decides. This only saves requests that it would refuse.
      const wait = result?.status === 'limited' ? result.retryAfterMs : result?.nextCaptureInMs;
      if (wait) {
        setCooldownLength(wait);
        startCooldown(wait);
      }
      const shared = result?.status === 'limited' && result.scope === 'address';
      setMessage(shared ? 'Many players share your network. Please wait a moment.' : undefined);
    } catch {
      setMessage('The server did not answer. Try again in a moment.');
    }
  }

  return (
    <>
      <CityMap
        city={city}
        teams={teams}
        onReady={setMap}
        onMove={(bounds) => {
          live.current?.follow(regionsInView(city, bounds));
        }}
        onCellClick={(cell) => {
          void capture(cell);
        }}
      />
      <header className="panel title">
        <h1>Hexfray</h1>
        <p>{city.name}</p>
        {player && team && (
          <>
            <p className="player">
              <span className="swatch" style={{ background: team.color }} />
              {player.nickname}, {team.name}
            </p>
            <Cooldown remainingMs={cooldown} totalMs={cooldownLength} />
          </>
        )}
      </header>
      {!player && (
        <JoinForm
          teams={teams}
          onJoined={(joined) => {
            setPlayer(joined);
            setMessage('Zoom in and click a cell to capture it.');
            // The server reads the new session while connecting.
            live.current?.connect();
          }}
        />
      )}
      {/* Always present, because screen readers only announce changes. */}
      <p className="panel status" role="status">
        {CONNECTION_PROBLEMS[status] ?? message}
      </p>
    </>
  );
}
