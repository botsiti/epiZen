import { useEffect, useState } from 'react';

interface Replay { progress?: number; playing: boolean }

/** Playback advances through file creation order independently of the layout simulation. */
export function useGraphReplay(count: number) {
  const [state, setState] = useState<Replay>({ playing: false });
  useEffect(() => {
    if (!state.playing) return;
    const duration = Math.min(18000, Math.max(4000, count * 12));
    let previous = performance.now();
    const visibility = () => { if (document.hidden) setState(s => ({ ...s, playing: false })); };
    document.addEventListener('visibilitychange', visibility);
    const timer = setInterval(() => {
      const now = performance.now(), step = (now - previous) / duration;
      previous = now;
      setState(s => {
        if (!s.playing) return s;
        const progress = Math.min(1, (s.progress ?? 0) + step);
        return { progress, playing: progress < 1 };
      });
    }, 90);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', visibility); };
  }, [state.playing, count]);
  return {
    ...state,
    toggle: () => setState(s => ({ progress: s.progress === 1 ? 0 : s.progress ?? 0, playing: !s.playing })),
    seek: (progress: number) => setState({ progress, playing: false }),
    close: () => setState({ playing: false }),
  };
}
