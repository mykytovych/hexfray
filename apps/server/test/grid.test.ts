import { cellToLatLng } from 'h3-js';
import { describe, expect, it } from 'vitest';
import { loadCity, parseCity } from '../src/geo/city-file.ts';
import { buildGrid } from '../src/geo/grid.ts';
import { h3ToBigint } from '../src/geo/h3-index.ts';
import { square, testCity } from './support/test-city.ts';

describe('buildGrid', () => {
  it('only contains cells whose center is inside the boundary', () => {
    const cells = buildGrid(testCity());
    expect(cells.length).toBeGreaterThan(50);
    for (const { h3Index } of cells) {
      const [lat, lng] = cellToLatLng(h3Index);
      expect(lng).toBeGreaterThan(30.5);
      expect(lng).toBeLessThan(30.52);
      expect(lat).toBeGreaterThan(50.45);
      expect(lat).toBeLessThan(50.46);
    }
  });

  it('leaves holes empty', () => {
    const outline = square(30.5, 50.45, 0.02, 0.01);
    const hole = square(30.505, 50.4525, 0.01, 0.005);
    const full = buildGrid(testCity({ polygons: [[outline]] }));
    const holed = buildGrid(testCity({ polygons: [[outline, hole]] }));
    const onlyHole = buildGrid(testCity({ polygons: [[hole]] }));
    expect(onlyHole.length).toBeGreaterThan(0);
    expect(holed.length).toBe(full.length - onlyHole.length);
  });

  it('does not repeat cells of overlapping polygons', () => {
    const [polygon] = testCity().polygons;
    if (!polygon) throw new Error('The test city has no polygon');
    expect(buildGrid(testCity({ polygons: [polygon, polygon] }))).toEqual(buildGrid(testCity()));
  });
});

describe('loadCity', () => {
  it('loads Kyiv with its two holes', async () => {
    const city = await loadCity('kyiv');
    expect(city).toMatchObject({ name: 'Kyiv', h3Resolution: 10, regionResolution: 7 });
    expect(city.polygons.map((polygon) => polygon.length)).toEqual([3]);
  });

  it('rejects names that would leave the data directory', async () => {
    await expect(loadCity('../secrets')).rejects.toThrow('Invalid city name');
  });
});

describe('parseCity', () => {
  it('rejects geometry that is not a polygon', () => {
    const point = { type: 'Point', coordinates: [30.5, 50.4] };
    const properties = { slug: 'x', name: 'X', h3Resolution: 10, regionResolution: 7 };
    expect(() => parseCity({ type: 'Feature', properties, geometry: point })).toThrow();
  });
});

describe('h3ToBigint', () => {
  it('keeps all digits, which a JavaScript number would not', () => {
    expect(h3ToBigint('8a11e6b5400ffff')).toBe('621811669873524735');
    expect(Number('621811669873524735').toString()).not.toBe('621811669873524735');
  });
});
