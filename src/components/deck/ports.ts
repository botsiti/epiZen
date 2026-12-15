import { clockView, fresh, timerCommand, type Fields } from '../../lib/deck/protocol';
import type { TimerApi } from '../calendar/useTimer';

export interface DeckHost {
  root: string;
  timer: TimerApi;
  enabled: boolean;
}
export interface Rights { control: boolean }

function inspect(host: DeckHost) {
  const { timer, root } = host;
  const { state, failures, saveError } = timer;
  const owner = state.session?.task.vault ?? state.pendingBreak?.task.vault ?? (state.rest ? state.lastTask?.vault : undefined);
  if (!host.enabled || (owner && owner !== root)) return undefined;
  const view = clockView(state, Date.now());
  if (view.seconds === 0 && (view.phase === 'pomodoro' || view.phase === 'rest')) {
    timer.tick();
    return undefined;
  }
  return { ...view, issue: saveError ? 'Save failed' : failures.size ? 'Write failed' : state.pending.length ? 'Saving' : undefined };
}

export function createDeck(get: () => DeckHost, rights: Rights) {
  const seen = new Map<string, number>();
  const handle = (tool: string, args: Fields): Fields => {
    if (args.version !== 1) return { error: 'Unsupported' };
    if (tool === 'hello') return { version: 1, status: 'Connected' };
    const host = get();
    const clock = inspect(host);
    if (tool === 'snapshot') return { version: 1, clock, ...rights };
    if (tool !== 'press' || !rights.control) return { error: 'Locked' };
    const now = Date.now();
    for (const [id, expires] of seen) if (expires <= now) seen.delete(id);
    const id = String(args.id);
    if (!fresh(args, now) || seen.has(id) || seen.size >= 128) return { error: 'Expired' };
    seen.set(id, now + 5000);
    if (!clock || args.generation !== clock.generation) return { error: 'Refresh' };
    const command = timerCommand(args, clock.phase);
    if (!command || (clock.issue && command !== 'pause' && command !== 'stop')) return { error: 'Unavailable' };
    host.timer[command]();
    return { ok: true };
  };
  return (tool: string, args: Fields) => Promise.resolve().then(() => handle(tool, args));
}
