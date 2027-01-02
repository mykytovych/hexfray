import type { CityInfo } from '@hexfray/shared';

/** West, south, east and north in degrees. */
export type Bounds = CityInfo['bounds'];

/**
 * Returns the ids of the regions that touch an area.
 *
 * The area is enlarged on every side, so that regions just outside the screen
 * are ready before they move into view.
 */
export function regionsInView(city: CityInfo, [west, south, east, north]: Bounds): string[] {
  const marginX = (east - west) / 4;
  const marginY = (north - south) / 4;
  return city.regions
    .filter(
      ({ bounds: [left, bottom, right, top] }) =>
        left <= east + marginX &&
        right >= west - marginX &&
        bottom <= north + marginY &&
        top >= south - marginY,
    )
    .map((region) => region.id);
}
