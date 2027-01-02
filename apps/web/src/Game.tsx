import type { CityInfo, Player, Team } from '@hexfray/shared';
import { useRef, useState } from 'react';
import { ApiError, captureCell, fetchOwners } from './api.ts';
import { CityMap } from './CityMap.tsx';
import { JoinForm } from './JoinForm.tsx';
import type { MapController } from './map-controller.ts';

const REJECTIONS = {
  already_owned: 'Your team already holds this cell.',
  unknown_cell: 'This cell is not part of the city.',
  not_joined: 'Join a team to capture cells.',
  unavailable: 'Captures are paused. Try again in a moment.',
} as const;

/** Everything the game needs before it can start. */
export interface GameData {
  readonly city: CityInfo;
  readonly teams: readonly Team[];
  readonly player: Player | null;
}

/** The map with the controls around it. */
export function Game({ data }: { readonly data: GameData }) {
  const { city, teams } = data;
  const [player, setPlayer] = useState(data.player);
  const [message, setMessage] = useState<string>();
  const map = useRef<MapController>(null);
  const team = teams.find(({ id }) => id === player?.teamId);

  async function showOwners(controller: MapController) {
    map.current = controller;
    try {
      controller.setOwners(await fetchOwners(new AbortController().signal));
    } catch (error) {
      console.error(error);
      setMessage('The captured cells could not be loaded. Reload the page to try again.');
    }
  }

  async function capture(cell: number) {
    if (!player) {
      setMessage('Join a team to capture cells.');
      return;
    }
    try {
      const result = await captureCell(cell);
      if (result.status === 'captured') map.current?.setOwner(cell, player.teamId);
      setMessage(result.status === 'rejected' ? REJECTIONS[result.reason] : undefined);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setPlayer(null);
        setMessage('Your session has ended. Join again to continue.');
        return;
      }
      console.error(error);
      setMessage('The server cannot be reached. Try again in a moment.');
    }
  }

  return (
    <>
      <CityMap
        city={city}
        teams={teams}
        onReady={(controller) => {
          void showOwners(controller);
        }}
        onCellClick={(cell) => {
          void capture(cell);
        }}
      />
      <header className="panel title">
        <h1>Hexfray</h1>
        <p>{city.name}</p>
        {player && team && (
          <p className="player">
            <span className="swatch" style={{ background: team.color }} />
            {player.nickname}, {team.name}
          </p>
        )}
      </header>
      {!player && (
        <JoinForm
          teams={teams}
          onJoined={(joined) => {
            setPlayer(joined);
            setMessage('Zoom in and click a cell to capture it.');
          }}
        />
      )}
      {/* Always present, because screen readers only announce changes. */}
      <p className="panel status" role="status">
        {message}
      </p>
    </>
  );
}
