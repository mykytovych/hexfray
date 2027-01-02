import { describe, expect, it } from 'vitest';
import { LocalBucket } from '../src/game/limits.ts';

describe('LocalBucket', () => {
  const limit = { burst: 3, refillMs: 100 };

  it('allows a burst and then one action per refill', () => {
    const bucket = new LocalBucket(limit, 0);
    expect([1, 2, 3, 4].map(() => bucket.take(1, 0))).toEqual([true, true, true, false]);
    expect(bucket.take(1, 100)).toBe(true);
    expect(bucket.take(1, 100)).toBe(false);
  });

  it('never holds more than the burst', () => {
    const bucket = new LocalBucket(limit, 0);
    const results = [1, 2, 3, 4].map(() => bucket.take(1, 1_000_000));
    expect(results).toEqual([true, true, true, false]);
  });

  it('makes the next actions wait after an expensive one', () => {
    const bucket = new LocalBucket(limit, 0);
    bucket.take(8, 0);
    expect(bucket.take(1, 500)).toBe(false);
    expect(bucket.take(1, 501)).toBe(true);
  });

  it('ignores a clock that goes back', () => {
    const bucket = new LocalBucket({ burst: 1, refillMs: 100 }, 1000);
    expect(bucket.take(1, 1000)).toBe(true);
    expect(bucket.take(1, 0)).toBe(false);
  });
});
