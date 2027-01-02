import cookie from '@fastify/cookie';
import { playerSchema, type Player } from '@hexfray/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

const COOKIE_NAME = 'hexfray_session';
const LIFETIME_SECONDS = 30 * 24 * 60 * 60;

const contentSchema = z.object({ player: playerSchema, issuedAt: z.number() });

/**
 * Makes signed cookies available. Must run before routes that use sessions.
 *
 * The cookie holds the player itself, so any server can answer without asking
 * a database. It is signed but not encrypted: players can read it, but every
 * change makes the signature invalid.
 */
export async function registerSessions(app: FastifyInstance, secret: string): Promise<void> {
  await app.register(cookie, { secret });
}

/** Stores a player in the session cookie of the response. */
export function writeSession(reply: FastifyReply, player: Player, now = Date.now()): void {
  const content = JSON.stringify({ player, issuedAt: now });
  void reply.setCookie(COOKIE_NAME, Buffer.from(content).toString('base64url'), {
    signed: true,
    path: '/',
    maxAge: LIFETIME_SECONDS,
    // Scripts cannot read the cookie, and other sites cannot send it with
    // their own POST requests.
    httpOnly: true,
    sameSite: 'lax',
    // Restricts the cookie to HTTPS when the request came over HTTPS.
    secure: 'auto',
  });
}

/**
 * Reads the player from the session cookie.
 *
 * @returns `undefined` when there is no cookie, the signature is wrong or the
 * session is too old. The age is checked here as well, because a client can
 * keep a cookie for longer than it was told to.
 */
export function readSession(request: FastifyRequest, now = Date.now()): Player | undefined {
  const raw = request.cookies[COOKIE_NAME];
  if (!raw) return undefined;
  const { valid, value } = request.unsignCookie(raw);
  if (!valid) return undefined;

  const content = contentSchema.safeParse(
    JSON.parse(Buffer.from(value, 'base64url').toString('utf8')),
  );
  if (!content.success) return undefined;
  const age = now - content.data.issuedAt;
  return age < LIFETIME_SECONDS * 1000 ? content.data.player : undefined;
}
