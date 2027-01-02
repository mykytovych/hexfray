import { GRID_TILES, type CityInfo } from '@hexfray/shared';
import { Map as MapLibreMap, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// Vite has to bundle the worker. By default MapLibre looks for it next to its
// own file, which does not exist under that name after a build.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useEffect, useRef, useState } from 'react';
import { addGrid, CELL_FILL_LAYER, GRID_SOURCE, loadBaseStyle } from './map-style.ts';

setWorkerUrl(workerUrl);

/** How far the map can be moved away from the city, in degrees. */
const MARGIN = 0.15;

/** Full-size map of a city with its grid. */
export function CityMap({ city }: { readonly city: CityInfo }) {
  const container = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState<string>();

  useEffect(() => {
    if (!container.current) return;
    const element = container.current;
    const controller = new AbortController();
    let map: MapLibreMap | undefined;

    loadBaseStyle(controller.signal)
      .then(({ style, available }) => {
        if (controller.signal.aborted) return;
        if (!available) setNotice('The street map is unavailable. The grid still works.');
        map = createMap(element, city, addGrid(style, city, window.location.origin));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.error(error);
        setNotice('The map could not start. Your browser may not support WebGL.');
      });

    return () => {
      controller.abort();
      map?.remove();
    };
  }, [city]);

  return (
    <>
      <div ref={container} className="map" aria-label={`Map of ${city.name}`} />
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
    </>
  );
}

function createMap(
  container: HTMLElement,
  city: CityInfo,
  style: ReturnType<typeof addGrid>,
): MapLibreMap {
  const [west, south, east, north] = city.bounds;
  const map = new MapLibreMap({
    container,
    style,
    bounds: city.bounds,
    fitBoundsOptions: { padding: 24 },
    maxBounds: [west - MARGIN, south - MARGIN, east + MARGIN, north + MARGIN],
    minZoom: GRID_TILES.minZoom,
    maxZoom: 18,
    // Turning and tilting only make it harder to hit a cell.
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new NavigationControl({ showCompass: false }), 'bottom-right');
  highlightHoveredCell(map);
  return map;
}

function highlightHoveredCell(map: MapLibreMap): void {
  let hovered: number | undefined;

  const setHovered = (id: number | undefined) => {
    if (id === hovered) return;
    for (const [cell, hover] of [
      [hovered, false],
      [id, true],
    ] as const) {
      if (cell === undefined) continue;
      map.setFeatureState(
        { source: GRID_SOURCE, sourceLayer: GRID_TILES.cellsLayer, id: cell },
        { hover },
      );
    }
    hovered = id;
    map.getCanvas().style.cursor = id === undefined ? '' : 'pointer';
  };

  map.on('mousemove', CELL_FILL_LAYER, (event) => {
    const id = event.features?.[0]?.id;
    setHovered(typeof id === 'number' ? id : undefined);
  });
  map.on('mouseleave', CELL_FILL_LAYER, () => {
    setHovered(undefined);
  });
}
