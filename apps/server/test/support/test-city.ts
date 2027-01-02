import type { City, Position } from '../../src/geo/city-file.ts';

/** Closed ring of an axis-aligned rectangle, sizes in degrees. */
export function square(west: number, south: number, width: number, height: number): Position[] {
  return [
    [west, south],
    [west + width, south],
    [west + width, south + height],
    [west, south + height],
    [west, south],
  ];
}

/** A rectangle in central Kyiv, small enough to import within milliseconds. */
export function testCity(overrides: Partial<City> = {}): City {
  return {
    slug: 'test',
    name: 'Test',
    h3Resolution: 10,
    regionResolution: 7,
    polygons: [[square(30.5, 50.45, 0.02, 0.01)]],
    ...overrides,
  };
}
