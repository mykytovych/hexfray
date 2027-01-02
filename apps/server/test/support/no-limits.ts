import type { Limits } from '../../src/game/limits.ts';

/** For tests about something else, which would only have to wait. */
export const NO_LIMITS: Limits = {
  captureCooldownMs: 0,
  playerCaptures: { burst: 1_000_000, refillMs: 1 },
  addressCaptures: { burst: 1_000_000, refillMs: 1 },
  addressJoins: { burst: 1_000_000, refillMs: 1 },
  addressConnections: 1_000_000,
};
