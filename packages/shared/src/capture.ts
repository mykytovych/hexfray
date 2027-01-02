import { z } from 'zod';

/** Request to capture a cell. */
export const captureSchema = z.object({
  /** Number of the cell in its city, the same as the feature id in grid tiles. */
  cell: z.number().int().min(0),
});

/** What happened to a {@link captureSchema} request. */
export const captureResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('captured'),
    /** Position of the capture in the history of the match. */
    seq: z.number().int().min(1),
    /** Milliseconds until the player can capture again. */
    nextCaptureInMs: z.number().min(0),
  }),
  /** Too many captures in a short time. */
  z.object({
    status: z.literal('limited'),
    /** Whether the player or everyone with the same network address is too fast. */
    scope: z.enum(['player', 'address']),
    retryAfterMs: z.number().min(0),
  }),
  z.object({
    status: z.literal('rejected'),
    reason: z.enum([
      /** The team of the player holds the cell already. */
      'already_owned',
      /** The cell is not part of the city. */
      'unknown_cell',
      /** The visitor has not joined a team, or the session has ended. */
      'not_joined',
      /** The game cannot accept captures at the moment. */
      'unavailable',
    ]),
  }),
]);

/** {@inheritDoc captureResultSchema} */
export type CaptureResult = z.infer<typeof captureResultSchema>;
