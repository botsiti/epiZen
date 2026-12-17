import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { still } from './effects';

// Small moves for the periodic pages, written here without dependencies after ideas from
// react-bits (CountUp). Each does nothing but its end state
// when the system asks for reduced motion, or when the e2e run turns motion off.

/** Ease-out with a long, soft landing, like a spring that doesn't overshoot. */
const drift = (t: number) => 1 - Math.pow(1 - t, 4);

/**
 * Show the real value on entry; glide from the displayed number when it changes.
 * Mutates `ref.current.textContent` directly in rAF to avoid 60–120Hz React re-renders.
 */
export function CountUp({ value, format = (n) => String(Math.round(n)), ms = 420 }: { value: number; format?: (n: number) => string; ms?: number }) {
  const spanRef = useRef<HTMLSpanElement>(null);
  const from = useRef(value);
  const formatRef = useRef(format);
  const [initialText] = useState(() => format(value));

  useLayoutEffect(() => {
    formatRef.current = format;
    if (still()) {
      from.current = value;
      if (spanRef.current) spanRef.current.textContent = format(value);
    }
  }, [value, format]);

  useEffect(() => {
    if (still()) {
      from.current = value;
      if (spanRef.current) spanRef.current.textContent = formatRef.current(value);
      return;
    }
    const start = from.current;
    if (start === value) {
      if (spanRef.current) spanRef.current.textContent = formatRef.current(value);
      return;
    }
    const began = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - began) / ms);
      const next = start + (value - start) * drift(t);
      from.current = next;
      if (spanRef.current) spanRef.current.textContent = formatRef.current(next);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, ms]);

  return <span ref={spanRef} className="count">{initialText}</span>;
}
