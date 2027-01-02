import { z } from 'zod';

/** One of the sides in a match. */
export const teamSchema = z.object({
  /** Number from 1 to 255. 0 stands for a cell that nobody owns. */
  id: z.number().int().min(1).max(255),
  name: z.string(),
  /** CSS color such as `#0072b2`. */
  color: z.string().regex(/^#[0-9a-f]{6}$/),
});

/** Response body of `GET /api/teams`. */
export const teamsSchema = z.array(teamSchema).min(2);

/**
 * Name of a player: 2 to 20 letters, digits, spaces, `_`, `-` or `.`.
 *
 * Letters of every alphabet are allowed. Invisible and control characters are
 * not, because they would let players imitate each other or break the layout.
 */
export const nicknameSchema = z
  .string()
  .transform((value) => value.normalize('NFC').trim().replace(/\s+/g, ' '))
  // The u flag counts a character outside the basic plane once, not twice.
  .refine((value) => /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]{1,19}$/u.test(value), {
    error: 'Use 2 to 20 letters, digits, spaces, dots, hyphens or underscores',
  });

/** Request body of `POST /api/session`. */
export const joinSchema = z.object({
  nickname: nicknameSchema,
  teamId: teamSchema.shape.id,
});

/** A person in the game. */
export const playerSchema = z.object({
  id: z.uuid(),
  nickname: z.string(),
  teamId: teamSchema.shape.id,
});

/** Response body of `GET /api/session` and `POST /api/session`. */
export const sessionSchema = z.object({
  /** `null` for a visitor who has not joined yet. */
  player: playerSchema.nullable(),
});

/** {@inheritDoc teamSchema} */
export type Team = z.infer<typeof teamSchema>;

/** {@inheritDoc playerSchema} */
export type Player = z.infer<typeof playerSchema>;
