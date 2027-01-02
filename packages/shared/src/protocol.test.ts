import { describe, expect, it } from 'vitest';
import { clientMessageSchema, MAX_CLIENT_MESSAGE_BYTES, MAX_REGIONS } from './protocol.ts';

const region = '871e61489ffffff';

describe('clientMessageSchema', () => {
  it.each([
    { type: 'subscribe', epoch: null, regions: [[region, null]] },
    { type: 'subscribe', epoch: 'a', regions: [[region, 12]] },
    { type: 'capture', requestId: 1, cell: 42 },
  ])('accepts %j', (message) => {
    expect(clientMessageSchema.parse(message)).toEqual(message);
  });

  it.each([
    { type: 'unknown' },
    { type: 'subscribe', epoch: null, regions: [['not a region', null]] },
    { type: 'subscribe', epoch: null, regions: [[region, -1]] },
    { type: 'subscribe', epoch: null, regions: Array(MAX_REGIONS + 1).fill([region, null]) },
    { type: 'capture', requestId: 1, cell: 1.5 },
    { type: 'capture', cell: 1 },
    null,
  ])('rejects invalid message %#', (message) => {
    expect(clientMessageSchema.safeParse(message).success).toBe(false);
  });

  it('allows the largest subscription within the size limit', () => {
    const regions = Array(MAX_REGIONS).fill([region, 9_999_999]);
    const message = { type: 'subscribe', epoch: 'x'.repeat(36), regions };
    expect(clientMessageSchema.safeParse(message).success).toBe(true);
    expect(JSON.stringify(message).length).toBeLessThan(MAX_CLIENT_MESSAGE_BYTES);
  });
});
