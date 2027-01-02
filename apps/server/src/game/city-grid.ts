import type { Database } from '../db/database.ts';

/**
 * Region of every cell of one city, kept in memory.
 *
 * Captures need it on every click. The grid of a city cannot change while a
 * match uses it, so it is loaded once.
 */
export class CityGrid {
  readonly #db: Database;
  readonly #citySlug: string;
  #regions: Promise<string[]> | undefined;

  constructor(db: Database, citySlug: string) {
    this.#db = db;
    this.#citySlug = citySlug;
  }

  /**
   * Returns the region of a cell.
   *
   * @param cell - Number of the cell, from a client.
   * @returns `undefined` when the city has no such cell. The grid only holds
   * cells inside the boundary, so this is also the boundary check.
   */
  async regionOf(cell: number): Promise<string | undefined> {
    this.#regions ??= this.#load();
    try {
      return (await this.#regions)[cell];
    } catch (error) {
      // Try again with the next request instead of failing forever.
      this.#regions = undefined;
      throw error;
    }
  }

  async #load(): Promise<string[]> {
    const result = await this.#db.query<{ region: string }>(
      `SELECT to_hex(region_h3) AS region
         FROM cells JOIN cities ON cities.id = cells.city_id
        WHERE cities.slug = $1
        ORDER BY cells.ordinal`,
      [this.#citySlug],
    );
    if (result.rows.length === 0) {
      throw new Error(`City "${this.#citySlug}" has not been imported`);
    }
    return result.rows.map((row) => row.region);
  }
}
