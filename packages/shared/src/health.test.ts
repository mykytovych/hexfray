import { describe, expect, it } from 'vitest';
import { readinessSchema } from './health.ts';

describe('readinessSchema', () => {
  it('accepts a complete response', () => {
    const body = { status: 'ready', checks: { postgres: 'up', redis: 'up' } };
    expect(readinessSchema.parse(body)).toEqual(body);
  });

  it('rejects a response with a missing check', () => {
    const body = { status: 'ready', checks: { postgres: 'up' } };
    expect(readinessSchema.safeParse(body).success).toBe(false);
  });
});
