import type { CityInfo, Region } from '@hexfray/shared';
import { describe, expect, it } from 'vitest';
import { regionsInView } from './regions.ts';

const region = (id: string, west: number): Region => ({
  id,
  first: 0,
  count: 1,
  bounds: [west, 0, west + 1, 1],
});
const city: CityInfo = {
  slug: 'test',
  name: 'Test',
  bounds: [0, 0, 10, 1],
  regions: [region('a', 0), region('b', 4), region('c', 9)],
  tilesPath: '/tiles/{z}/{x}/{y}',
};

describe('regionsInView', () => {
  it('returns all regions when the whole city is visible', () => {
    expect(regionsInView(city, [-1, -1, 11, 2])).toEqual(['a', 'b', 'c']);
  });

  it('leaves out regions that are far away', () => {
    expect(regionsInView(city, [4.2, 0.2, 4.4, 0.4])).toEqual(['b']);
  });

  it('includes regions just outside the screen', () => {
    expect(regionsInView(city, [1.2, 0, 2.2, 1])).toEqual(['a']);
  });
});
