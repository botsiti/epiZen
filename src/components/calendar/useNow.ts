import { useEffect, useState } from 'react';

/**
 * The time now, in milliseconds, kept current every `every` ms while `active`.
 * For second-or-slower cadences (`every >= 1000`), aligns ticks to the next second boundary so
 * countdown/elapsed readouts stay crisp at 1 Hz instead of 4 Hz.
 */
export function useNow(active: boolean, every: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    let interval: ReturnType<typeof setInterval> | undefined;
    let align: ReturnType<typeof setTimeout> | undefined;
    const update = () => setNow(Date.now());
    const first = setTimeout(update, 0);
    if (every >= 1000) {
      const delay = 1000 - (Date.now() % 1000);
      align = setTimeout(() => {
        update();
        interval = setInterval(update, every);
      }, delay);
    } else {
      interval = setInterval(update, every);
    }
    return () => {
      clearTimeout(first);
      clearTimeout(align);
      clearInterval(interval);
    };
  }, [active, every]);
  return now;
}
