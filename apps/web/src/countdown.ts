import { useEffect, useRef, useState } from 'react';

/** Time between two updates of the display. */
const TICK_MS = 100;

/**
 * Counts down to zero.
 *
 * Calculates from the clock instead of adding up ticks, because browsers slow
 * down timers of pages in the background.
 *
 * @returns Remaining milliseconds, and a function that starts a countdown.
 */
export function useCountdown(): [remainingMs: number, start: (milliseconds: number) => void] {
  const [remaining, setRemaining] = useState(0);
  const end = useRef(0);

  useEffect(() => {
    if (remaining === 0) return;
    const timer = setTimeout(
      () => {
        setRemaining(Math.max(0, end.current - performance.now()));
      },
      Math.min(TICK_MS, remaining),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [remaining]);

  const start = (milliseconds: number) => {
    end.current = performance.now() + milliseconds;
    setRemaining(milliseconds);
  };
  return [remaining, start];
}
