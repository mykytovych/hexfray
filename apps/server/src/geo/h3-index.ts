/**
 * Converts an H3 index from its usual text form to a decimal string that
 * PostgreSQL accepts as `bigint`.
 *
 * A JavaScript number cannot hold it: H3 indexes use more than 53 bits.
 *
 * @example
 * h3ToBigint('8a11e6b5400ffff') // '621811669873524735'
 */
export function h3ToBigint(h3Index: string): string {
  return BigInt(`0x${h3Index}`).toString();
}
