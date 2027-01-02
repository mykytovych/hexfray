import type { Region } from '@hexfray/shared';
import type { Database } from '../db/database.ts';
import { findCity, type StoredCity } from '../db/grid-tiles.ts';
import { listRegions } from '../db/regions.ts';

/** A city and its regions, kept in memory. */
export interface LoadedCity {
  readonly city: StoredCity;
  readonly regions: readonly Region[];
  /**
   * Returns the region of a cell.
   *
   * @param cell - Number of the cell, from a client.
   * @returns `undefined` when the city has no such cell. The grid only holds
   * cells inside the boundary, so this is also the boundary check.
   */
  regionOf(cell: number): Region | undefined;
}

/**
 * Loads the city of this server once.
 *
 * The grid cannot change while a match uses it, and the keeper starts a match
 * as soon as the city exists.
 */
export class CityGrid {
  readonly #db: Database;
  readonly #citySlug: string;
  #loaded: Promise<LoadedCity> | undefined;

  constructor(db: Database, citySlug: string) {
    this.#db = db;
    this.#citySlug = citySlug;
  }

  /** @throws When the city was not imported or PostgreSQL is down. */
  async load(): Promise<LoadedCity> {
    this.#loaded ??= this.#read();
    try {
      return await this.#loaded;
    } catch (error) {
      // Try again with the next request instead of failing forever.
      this.#loaded = undefined;
      throw error;
    }
  }

  async #read(): Promise<LoadedCity> {
    const city = await findCity(this.#db, this.#citySlug);
    if (!city) throw new Error(`City "${this.#citySlug}" has not been imported`);
    const regions = await listRegions(this.#db, city.id);
    const regionByCell = regions.flatMap((region) => Array<Region>(region.count).fill(region));
    return { city, regions, regionOf: (cell) => regionByCell[cell] };
  }
}
