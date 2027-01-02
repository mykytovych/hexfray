import { GRID_TILES, type CityInfo, type Team } from '@hexfray/shared';
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';

const BASE_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';

/** Name of the map source that holds the grid. */
export const GRID_SOURCE = 'grid';

/** Name of the layer that reacts to the pointer. It covers each whole cell. */
export const CELL_FILL_LAYER = 'cell-fill';

/** Used when the base map is unavailable. The game works without streets. */
const plainStyle: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#f2f3f0' } }],
};

const NEUTRAL = '#33475b';

const owner: ExpressionSpecification = ['coalesce', ['feature-state', 'team'], 0];
const hovered: ExpressionSpecification = ['boolean', ['feature-state', 'hover'], false];

/** Chooses the color of a cell from the team in its feature state. */
function ownerColor(teams: readonly Team[]): ExpressionSpecification {
  // The type wants at least one pair, which a mapped list cannot prove.
  return [
    'match',
    owner,
    ...teams.flatMap((team) => [team.id, team.color]),
    NEUTRAL,
  ] as unknown as ExpressionSpecification;
}

const gridLayers = (teams: readonly Team[]): LayerSpecification[] => [
  {
    id: CELL_FILL_LAYER,
    type: 'fill',
    source: GRID_SOURCE,
    'source-layer': GRID_TILES.cellsLayer,
    paint: {
      'fill-color': ownerColor(teams),
      'fill-opacity': [
        'case',
        ['==', owner, 0],
        ['case', hovered, 0.35, 0.05],
        ['case', hovered, 0.75, 0.5],
      ],
      // Neighbors share an edge. Smoothing both sides would draw a faint line
      // between all cells, even where no border is wanted.
      'fill-antialias': false,
    },
  },
  {
    id: 'cell-border',
    type: 'line',
    source: GRID_SOURCE,
    'source-layer': GRID_TILES.cellsLayer,
    // Zoomed out, a cell is a few pixels wide and borders would hide the map.
    minzoom: 12,
    paint: {
      'line-color': NEUTRAL,
      'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.3, 16, 1.2],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0, 13, 0.35, 16, 0.55],
    },
  },
  {
    id: 'city-boundary',
    type: 'line',
    source: GRID_SOURCE,
    'source-layer': GRID_TILES.boundaryLayer,
    paint: { 'line-color': NEUTRAL, 'line-width': 2, 'line-opacity': 0.8 },
  },
];

/** A map style, and whether it had to do without the base map. */
export interface BaseStyle {
  readonly style: StyleSpecification;
  readonly available: boolean;
}

/** Loads the base map, or falls back to an empty one when that fails. */
export async function loadBaseStyle(signal: AbortSignal): Promise<BaseStyle> {
  try {
    const response = await fetch(BASE_STYLE_URL, { signal });
    if (!response.ok) throw new Error(`Unexpected status ${response.status}`);
    return { style: (await response.json()) as StyleSpecification, available: true };
  } catch (error) {
    if (signal.aborted) throw error;
    return { style: plainStyle, available: false };
  }
}

/**
 * Adds the grid of a city to a base map.
 *
 * @param origin - Origin of the server, because map workers cannot resolve
 * relative URLs.
 */
export function addGrid(
  base: StyleSpecification,
  city: CityInfo,
  teams: readonly Team[],
  origin: string,
): StyleSpecification {
  // Below the first label, so that street and place names stay readable.
  const firstLabel = base.layers.findIndex((layer) => layer.type === 'symbol');
  const index = firstLabel === -1 ? base.layers.length : firstLabel;
  return {
    ...base,
    sources: {
      ...base.sources,
      [GRID_SOURCE]: {
        type: 'vector',
        // Joined as text: the URL class would escape the {z}/{x}/{y} braces.
        tiles: [`${origin}${city.tilesPath}`],
        minzoom: GRID_TILES.minZoom,
        maxzoom: GRID_TILES.maxZoom,
        bounds: city.bounds,
        attribution:
          '<a href="https://www.openstreetmap.org/copyright" target="_blank">© OpenStreetMap contributors</a>',
      },
    },
    layers: base.layers.toSpliced(index, 0, ...gridLayers(teams)),
  };
}
