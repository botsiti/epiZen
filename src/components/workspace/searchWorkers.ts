/** Embedded query blocks share a bounded number of running workers with the search dialog. */
const waiting: (() => void)[] = [];
let running = 0;
export function scheduleSearch(start: (release: () => void) => void, foreground: boolean) {
  let started = false, done = false;
  const release = () => {
    if (done) return;
    done = true;
    if (started) running--;
    else {
      const index = waiting.indexOf(launch);
      if (index >= 0) waiting.splice(index, 1);
    }
    while (running < 2 && waiting.length) waiting.shift()!();
  };
  const launch = () => { started = true; running++; start(release); };
  if (running < 2) launch();
  else if (foreground) waiting.unshift(launch);
  else waiting.push(launch);
  return release;
}
