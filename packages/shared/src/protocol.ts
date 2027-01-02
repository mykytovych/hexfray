import { z } from 'zod';
import { captureResultSchema, captureSchema } from './capture.ts';

/**
 * Name and version of the WebSocket protocol.
 *
 * Client and server agree on it while connecting. Increase the number for a
 * change that older clients would misunderstand.
 */
export const PROTOCOL = 'hexfray.v1';

/** Path of the WebSocket endpoint. */
export const LIVE_PATH = '/api/live';

/** Largest message that the server accepts, in bytes. */
export const MAX_CLIENT_MESSAGE_BYTES = 16 * 1024;

/** Most regions that a client can subscribe to. */
export const MAX_REGIONS = 400;

/** Reasons for closing a connection. 4000 to 4999 are free for applications. */
export const CLOSE_CODES = {
  /** The server restarts. The client should connect again. */
  restart: 1012,
  /** The client did not follow the protocol. */
  invalidMessage: 4400,
  /** The client speaks another version and has to be reloaded. */
  unsupportedProtocol: 4406,
  /** There are too many connections from the same network address. */
  tooManyConnections: 4429,
  /** The client sent too many messages in a short time. */
  tooManyMessages: 4430,
} as const;

const regionId = z.string().regex(/^[0-9a-f]{15}$/);
const seq = z.number().int().min(0);
const teamId = z.number().int().min(0).max(255);

/**
 * Chooses the regions that a client wants to follow. Replaces the previous
 * choice.
 *
 * With each region comes the last sequence number that the client knows, or
 * `null`. The server answers with a snapshot if anything has changed since.
 */
export const subscribeMessageSchema = z.object({
  type: z.literal('subscribe'),
  /** Epoch of the sequence numbers, or `null` if the client has none. */
  epoch: z.string().max(64).nullable(),
  regions: z.array(z.tuple([regionId, seq.nullable()])).max(MAX_REGIONS),
});

/** Asks to capture a cell. */
export const captureMessageSchema = captureSchema.extend({
  type: z.literal('capture'),
  /** Chosen by the client and repeated in the answer. */
  requestId: z.number().int().min(0),
});

/** Every message that a client can send. */
export const clientMessageSchema = z.discriminatedUnion('type', [
  subscribeMessageSchema,
  captureMessageSchema,
]);

/** First message after connecting. */
export const welcomeMessageSchema = z.object({
  type: z.literal('welcome'),
  /** Milliseconds between two heartbeats. */
  heartbeatMs: z.number().int().min(1),
});

/** Complete state of some regions. */
export const snapshotMessageSchema = z.object({
  type: z.literal('snapshot'),
  /**
   * Changes when the server had to rebuild its state. Numbers from different
   * epochs must not be compared.
   */
  epoch: z.string(),
  regions: z.array(
    z.object({
      id: regionId,
      seq,
      /** One byte per cell in base64: the team, or 0 for nobody. */
      owners: z.base64(),
    }),
  ),
});

/**
 * Changes in one region.
 *
 * It contains every event after `from` up to and including `to`. A client that
 * knows a number lower than `from` has missed something.
 */
export const deltaMessageSchema = z.object({
  type: z.literal('delta'),
  epoch: z.string(),
  region: regionId,
  from: seq,
  to: seq,
  /** Number of each changed cell and the team that holds it now. */
  changes: z.array(z.tuple([z.number().int().min(0), teamId])),
});

/** Answer to a {@link captureMessageSchema}. */
export const captureResultMessageSchema = z.object({
  type: z.literal('captureResult'),
  requestId: z.number().int().min(0),
  result: captureResultSchema,
});

/**
 * Proves that the connection still works.
 *
 * WebSocket has its own ping, and the server uses it to find dead clients.
 * Browsers hide it from scripts, so the client needs a visible message.
 */
export const heartbeatMessageSchema = z.object({ type: z.literal('heartbeat') });

/** Every message that the server can send. */
export const serverMessageSchema = z.discriminatedUnion('type', [
  welcomeMessageSchema,
  snapshotMessageSchema,
  deltaMessageSchema,
  captureResultMessageSchema,
  heartbeatMessageSchema,
]);

/** {@inheritDoc subscribeMessageSchema} */
export type SubscribeMessage = z.infer<typeof subscribeMessageSchema>;

/** {@inheritDoc clientMessageSchema} */
export type ClientMessage = z.infer<typeof clientMessageSchema>;

/** {@inheritDoc snapshotMessageSchema} */
export type SnapshotMessage = z.infer<typeof snapshotMessageSchema>;

/** {@inheritDoc deltaMessageSchema} */
export type DeltaMessage = z.infer<typeof deltaMessageSchema>;

/** {@inheritDoc serverMessageSchema} */
export type ServerMessage = z.infer<typeof serverMessageSchema>;
