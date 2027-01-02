import { GRID_TILES, type CityInfo } from '@hexfray/shared';
import {
  Map as MapLibreMap,
  NavigationControl,
  setWorkerUrl,
  type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// Vite has to bundle the worker. By default MapLibre looks for it next to its
// own file, which does not exist under that name after a build.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { CELL_FILL_LAYER, GRID_SOURCE } from './map-style.ts';
import type { Bounds } from './regions.ts';

setWorkerUrl(workerUrl);

/** How far the map can be moved away from the city, in degrees. */
const MARGIN = 0.15;

/** Below this zoom cells are too small to hit the right one. */
const MIN_CAPTURE_ZOOM = 12.5;

/** Changes the map from outside without React rendering it again. */
export interface MapController {
  /** Colors a cell for a team, or removes the color for team 0. */
  setOwner(cell: number, teamId: number): void;
  /** Returns the visible area. */
  getBounds(): Bounds;
  /** Releases the map. */
  remove(): void;
}

/** Options for {@link createMap}. */
export interface CreateMapOptions {
  readonly container: HTMLElement;
  readonly city: CityInfo;
  readonly style: StyleSpecification;
  /** Called when the grid can be colored. */
  readonly onReady: (controller: MapController) => void;
  /** Called after the visible area has changed. */
  readonly onMove: (bounds: Bounds) => void;
  /** Called with the number of the cell. */
  readonly onCellClick: (cell: number) => void;
}

/**
 * Creates the map of a city.
 *
 * @throws When the browser does not support WebGL.
 */
export function createMap(options: CreateMapOptions): Pick<MapController, 'remove'> {
  const { container, city, style, onReady, onMove, onCellClick } = options;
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
    // A second quick click should capture another cell and not zoom in.
    doubleClickZoom: false,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new NavigationControl({ showCompass: false }), 'bottom-right');
  highlightHoveredCell(map);

  map.on('click', CELL_FILL_LAYER, (event) => {
    const id = event.features?.[0]?.id;
    if (typeof id !== 'number') return;
    if (map.getZoom() < MIN_CAPTURE_ZOOM) {
      map.easeTo({ center: event.lngLat, zoom: 14 });
      return;
    }
    onCellClick(id);
  });

  const remove = () => {
    map.remove();
  };
  const getBounds = (): Bounds => {
    const view = map.getBounds();
    return [view.getWest(), view.getSouth(), view.getEast(), view.getNorth()];
  };
  // Most cells of a snapshot have not changed, and comparing numbers is much
  // cheaper than changing the map.
  const shown = new Map<number, number>();
  map.once('load', () => {
    onReady({
      setOwner(cell, team) {
        if ((shown.get(cell) ?? 0) === team) return;
        shown.set(cell, team);
        setCellState(map, cell, { team });
      },
      getBounds,
      remove,
    });
    map.on('moveend', () => {
      onMove(getBounds());
    });
  });
  return { remove };
}

function setCellState(map: MapLibreMap, cell: number, state: Record<string, unknown>): void {
  map.setFeatureState({ source: GRID_SOURCE, sourceLayer: GRID_TILES.cellsLayer, id: cell }, state);
}

function highlightHoveredCell(map: MapLibreMap): void {
  let hovered: number | undefined;

  const setHovered = (cell: number | undefined) => {
    if (cell === hovered) return;
    if (hovered !== undefined) setCellState(map, hovered, { hover: false });
    if (cell !== undefined) setCellState(map, cell, { hover: true });
    hovered = cell;
    map.getCanvas().style.cursor = cell === undefined ? '' : 'pointer';
  };

  map.on('mousemove', CELL_FILL_LAYER, (event) => {
    const id = event.features?.[0]?.id;
    setHovered(typeof id === 'number' ? id : undefined);
  });
  map.on('mouseleave', CELL_FILL_LAYER, () => {
    setHovered(undefined);
  });
}
