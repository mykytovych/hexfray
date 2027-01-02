import type { CityInfo, Team } from '@hexfray/shared';
import type { StyleSpecification } from 'maplibre-gl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addGrid, CELL_FILL_LAYER, GRID_SOURCE, loadBaseStyle } from './map-style.ts';

const city: CityInfo = {
  slug: 'test',
  name: 'Test',
  bounds: [30.5, 50.45, 30.52, 50.46],
  regions: [],
  tilesPath: '/api/city/tiles/v1/{z}/{x}/{y}',
};

const teams: Team[] = [
  { id: 1, name: 'One', color: '#111111' },
  { id: 2, name: 'Two', color: '#222222' },
];

const base: StyleSpecification = {
  version: 8,
  sources: { streets: { type: 'vector', url: 'https://example.com/tiles' } },
  layers: [
    { id: 'background', type: 'background' },
    { id: 'street-names', type: 'symbol', source: 'streets', 'source-layer': 'names' },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('addGrid', () => {
  it('puts the grid above the map and below the labels', () => {
    const ids = addGrid(base, city, teams, 'http://localhost').layers.map((layer) => layer.id);
    expect(ids).toEqual([
      'background',
      'cell-fill',
      'cell-border',
      'city-boundary',
      'street-names',
    ]);
  });

  it('gives every team its color', () => {
    const style = addGrid(base, city, teams, 'http://localhost');
    const fill = style.layers.find((layer) => layer.id === CELL_FILL_LAYER);
    const color = JSON.stringify(fill?.paint);
    expect(color).toContain('1,"#111111",2,"#222222"');
  });

  it('keeps the placeholders in the tile URL', () => {
    const style = addGrid(base, city, teams, 'http://localhost');
    expect(style.sources[GRID_SOURCE]).toMatchObject({
      tiles: ['http://localhost/api/city/tiles/v1/{z}/{x}/{y}'],
    });
    expect(style.sources).toHaveProperty('streets');
  });
});

describe('loadBaseStyle', () => {
  it('returns the style of the tile provider', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json(base)));
    await expect(loadBaseStyle(new AbortController().signal)).resolves.toEqual({
      style: base,
      available: true,
    });
  });

  it('falls back to a plain map that can still show the grid', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    const { style, available } = await loadBaseStyle(new AbortController().signal);
    expect(available).toBe(false);
    expect(addGrid(style, city, teams, 'http://localhost').layers.at(-1)?.id).toBe('city-boundary');
  });

  it('does not fall back when the request was canceled', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('canceled')));
    await expect(loadBaseStyle(AbortSignal.abort())).rejects.toThrow('canceled');
  });
});
