/** Monotone Hermite interpolation for evenly spaced samples. Flatten extrema
 * and split at missing days so the curve invents neither peaks nor records. */
export function seriesPath(values: (number | undefined)[], x: (i: number) => number, y: (value: number) => number) {
  const runs: { first: number; last: number; path: string }[] = [];
  let start = 0;
  while (start < values.length) {
    if (values[start] === undefined) { start++; continue; }
    let last = start;
    while (last + 1 < values.length && values[last + 1] !== undefined) last++;
    const point = (i: number) => y(values[i]!);
    const slope = (i: number) => {
      if (i === start) return point(i + 1) - point(i);
      if (i === last) return point(i) - point(i - 1);
      const a = point(i) - point(i - 1), b = point(i + 1) - point(i);
      return a * b > 0 ? 2 * a * b / (a + b) : 0;
    };
    let path = `M${x(start)} ${point(start)}`;
    for (let i = start; i < last; i++) {
      const dx = (x(i + 1) - x(i)) / 3;
      path += ` C${x(i) + dx} ${point(i) + slope(i) / 3} ${x(i + 1) - dx} ${point(i + 1) - slope(i + 1) / 3} ${x(i + 1)} ${point(i + 1)}`;
    }
    if (last > start) runs.push({ first: start, last, path });
    start = last + 1;
  }
  return runs;
}
