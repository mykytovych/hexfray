import type { CityInfo, Team } from '@hexfray/shared';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { createMap, type MapController } from './map-controller.ts';
import type { Bounds } from './regions.ts';
import { addGrid, loadBaseStyle } from './map-style.ts';

/** Properties of {@link CityMap}. */
export interface CityMapProps {
  readonly city: CityInfo;
  readonly teams: readonly Team[];
  /** Called once the grid can be colored. */
  readonly onReady: (controller: MapController) => void;
  readonly onMove: (bounds: Bounds) => void;
  readonly onCellClick: (cell: number) => void;
}

/** Full-size map of a city with its grid. */
export function CityMap({ city, teams, onReady, onMove, onCellClick }: CityMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<string>();
  // Always call the latest handlers without creating the map again.
  const handleReady = useEffectEvent(onReady);
  const handleMove = useEffectEvent(onMove);
  const handleCellClick = useEffectEvent(onCellClick);

  useEffect(() => {
    if (!container.current) return;
    const element = container.current;
    const abort = new AbortController();
    let map: Pick<MapController, 'remove'> | undefined;

    loadBaseStyle(abort.signal)
      .then(({ style, available }) => {
        if (abort.signal.aborted) return;
        if (!available) setProblem('The street map is unavailable. The grid still works.');
        map = createMap({
          container: element,
          city,
          style: addGrid(style, city, teams, window.location.origin),
          onReady: (controller) => {
            handleReady(controller);
          },
          onMove: (bounds) => {
            handleMove(bounds);
          },
          onCellClick: (cell) => {
            handleCellClick(cell);
          },
        });
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        console.error(error);
        setProblem('The map could not start. Your browser may not support WebGL.');
      });

    return () => {
      abort.abort();
      map?.remove();
    };
  }, [city, teams]);

  return (
    <>
      <div ref={container} className="map" aria-label={`Map of ${city.name}`} />
      {problem && (
        <p className="panel problem" role="status">
          {problem}
        </p>
      )}
    </>
  );
}
