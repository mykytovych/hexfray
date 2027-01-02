import type { IncomingMessage } from 'node:http';
import { isIPv4, isIPv6 } from 'node:net';
import proxyAddr from '@fastify/proxy-addr';

/** Returns the network address that limits are counted for. */
export type AddressReader = (request: IncomingMessage) => string;

/**
 * Creates a function that finds out who sent a request.
 *
 * Behind a reverse proxy every connection comes from the proxy, and the real
 * address is in the `X-Forwarded-For` header. Anyone can send this header, so
 * it only counts when the connection comes from a proxy that we trust.
 * Otherwise a script could pretend to be a new visitor with every request.
 *
 * @param trustedProxies - Addresses, ranges such as `10.0.0.0/8`, or the names
 * `loopback`, `linklocal` and `uniquelocal`.
 */
export function createAddressReader(trustedProxies: readonly string[]): AddressReader {
  const trust = proxyAddr.compile([...trustedProxies]);
  return (request) => addressGroup(proxyAddr(request, trust));
}

/**
 * Returns what belongs to one customer of an internet provider.
 *
 * With IPv4 that is a single address. With IPv6 a home gets at least a /64
 * network with 2^64 addresses, so a limit for single addresses would have no
 * effect.
 */
export function addressGroup(address: string): string {
  const withoutZone = address.split('%')[0] ?? '';
  // IPv4 addresses look like this when the server listens on IPv6.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(withoutZone)?.[1];
  if (mapped !== undefined) return mapped;
  if (isIPv4(withoutZone)) return withoutZone;
  if (!isIPv6(withoutZone)) return 'unknown';

  // "::" stands for as many zeros as are missing from eight groups.
  const [start = '', end = ''] = withoutZone.split('::');
  const before = start === '' ? [] : start.split(':');
  const after = end === '' ? [] : end.split(':');
  const zeros = Array<string>(Math.max(0, 8 - before.length - after.length)).fill('0');
  const network = [...before, ...zeros, ...after].slice(0, 4);
  return `${network.map((group) => parseInt(group, 16).toString(16)).join(':')}::/64`;
}
