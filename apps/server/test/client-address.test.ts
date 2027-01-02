import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { addressGroup, createAddressReader } from '../src/client-address.ts';

/** The parts of a request that the address depends on. */
function request(remoteAddress: string, forwardedFor?: string): IncomingMessage {
  const headers = forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor };
  return { socket: { remoteAddress }, headers } as unknown as IncomingMessage;
}

describe('createAddressReader', () => {
  it('ignores X-Forwarded-For by default', () => {
    const addressOf = createAddressReader([]);
    expect(addressOf(request('203.0.113.7', '1.2.3.4'))).toBe('203.0.113.7');
  });

  it('ignores the header from a client that is not a trusted proxy', () => {
    const addressOf = createAddressReader(['10.0.0.0/8']);
    expect(addressOf(request('203.0.113.7', '1.2.3.4'))).toBe('203.0.113.7');
  });

  it('uses the address that the trusted proxy has added', () => {
    const addressOf = createAddressReader(['10.0.0.0/8']);
    expect(addressOf(request('10.0.0.2', '203.0.113.7'))).toBe('203.0.113.7');
    // The client sent "1.2.3.4" itself. The proxy added the real address.
    expect(addressOf(request('10.0.0.2', '1.2.3.4, 203.0.113.7'))).toBe('203.0.113.7');
  });
});

describe('addressGroup', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:db8:1:2::1', '2001:db8:1:2::/64'],
    ['2001:0DB8:0001:0002::ffff', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
    ['nonsense', 'unknown'],
  ])('turns %s into %s', (address, group) => {
    expect(addressGroup(address)).toBe(group);
  });
});
