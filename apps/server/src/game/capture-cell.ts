import type { CaptureResult, Player } from '@hexfray/shared';
import type { CityGrid } from './city-grid.ts';
import type { GameStore } from './game-store.ts';

/** Handles a request to capture a cell. */
export type CaptureCell = (
  player: Player | undefined,
  cell: number,
  address: string,
) => Promise<CaptureResult>;

/**
 * Creates the function that checks and performs captures.
 *
 * It never throws. A player cannot do anything about an internal error except
 * to try again later.
 */
export function createCaptureCell(
  grid: CityGrid,
  store: GameStore,
  onError: (error: unknown) => void,
): CaptureCell {
  return async (player, cell, address) => {
    if (!player) return { status: 'rejected', reason: 'not_joined' };
    try {
      const region = (await grid.load()).regionOf(cell);
      if (!region) return { status: 'rejected', reason: 'unknown_cell' };
      return await store.capture(cell, region.id, player, address);
    } catch (error) {
      onError(error);
      return { status: 'rejected', reason: 'unavailable' };
    }
  };
}
