/** Properties of {@link Cooldown}. */
export interface CooldownProps {
  /** Milliseconds until the next capture is possible. */
  readonly remainingMs: number;
  /** Length of the whole wait, for the bar. */
  readonly totalMs: number;
}

/** Shows whether the player can capture a cell, or how long it takes. */
export function Cooldown({ remainingMs, totalMs }: CooldownProps) {
  const waiting = remainingMs > 0;
  // Rounded up, so that it never says 0.0 while the player still has to wait.
  const seconds = (Math.ceil(remainingMs / 100) / 10).toFixed(1);
  return (
    <div className="cooldown">
      <p>{waiting ? `Next capture in ${seconds} s` : 'Ready to capture'}</p>
      <progress
        aria-label="Time until the next capture"
        max={1}
        value={waiting ? 1 - remainingMs / totalMs : 1}
      />
    </div>
  );
}
