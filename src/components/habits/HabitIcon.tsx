import { SphereSymbol } from '../SphereSymbol';

const artwork = import.meta.glob<string>('./icons/*.png', { eager: true, query: '?url', import: 'default' });

// Compact automatic marks use the habit's color. Explicit artwork and emoji
// selections below still use the original icon stored in the note.
const shapes = {
  sunrise: 'M11 3a1 1 0 0 1 2 0v3a1 1 0 0 1-2 0zM3.3 6.7a1 1 0 0 1 1.4-1.4L7 7.6A1 1 0 0 1 5.6 9zM17 7.6l2.3-2.3a1 1 0 1 1 1.4 1.4L18.4 9A1 1 0 0 1 17 7.6ZM5 15a7 7 0 0 1 14 0h3a1 1 0 0 1 0 2H2a1 1 0 0 1 0-2zm1 4h12a1 1 0 0 1 0 2H6a1 1 0 0 1 0-2Z',
  moon: 'M21.2 14.8A9.8 9.8 0 1 1 9.2 2.5c.8-.2 1.2.4.9 1.1A8 8 0 0 0 20 13.8c.8-.3 1.4.2 1.2 1Z',
  water: 'M11.2 2.4a1 1 0 0 1 1.6 0C15.5 6 19.5 10 19.5 14.3a7.5 7.5 0 0 1-15 0c0-4.3 4-8.3 6.7-11.9ZM8 13a1 1 0 0 0-1 1 5 5 0 0 0 5 5 1 1 0 1 0 0-2 3 3 0 0 1-3-3 1 1 0 0 0-1-1Z',
  tea: 'M4 5h14a5 5 0 1 1 0 10h-1.5a6.5 6.5 0 0 1-5.7 3.2H9A6.5 6.5 0 0 1 2.5 12V6.5A1.5 1.5 0 0 1 4 5Zm13.5 2v5q0 .5-.1 1h.6a3 3 0 0 0 0-6ZM3 20h15a1 1 0 0 1 0 2H3a1 1 0 0 1 0-2Z',
  journal: 'M6 3H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h2ZM8 3h10a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H8Zm3 4v2h7V7Zm0 4v2h5v-2Z',
  clock: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Zm-1 4v6q0 .5.4.8l4 3a1 1 0 1 0 1.2-1.6L13 11.5V6a1 1 0 0 0-2 0Z',
  book: 'M11 6C8.5 4 5 3.5 2 4.3a1 1 0 0 0-.8 1V18a1 1 0 0 0 1.2 1c3.4-.8 6.2-.3 8.6 1.2Zm2 0c2.5-2 6-2.5 9-1.7a1 1 0 0 1 .8 1V18a1 1 0 0 1-1.2 1c-3.4-.8-6.2-.3-8.6 1.2Z',
  lotus: 'M12 2Q19 10 12 18 5 10 12 2ZM1 8q6 0 9 10Q2 17 1 8Zm22 0q-1 9-9 10 3-10 9-10ZM2 17q7 2 10 2t10-2q-2 5-10 5T2 17Z',
  music: 'M9 5q0-1.5 1.5-1.7L19 2q2-.3 2 1.5V16c0 3-2.1 4-4.2 4a3 3 0 1 1-.2-6l2.4-.4V7L11 8.2V18c0 2.7-1.9 4.1-4.3 4.1a3.1 3.1 0 1 1-.3-6.2L9 15.4Z',
};

function automaticIcon(name: string, kind?: string): keyof typeof shapes | 'Health/Fitness' | 'Personal Growth' {
  if (/morning|sunrise|forest/i.test(name)) return 'sunrise';
  if (/sleep|night|bedtime/i.test(name)) return 'moon';
  if (/water|hydrat/i.test(name)) return 'water';
  if (/sweet|\btea\b|coffee|meal/i.test(name)) return 'tea';
  if (/conscious|reflect|journal/i.test(name)) return 'journal';
  if (/hour|focus|time/i.test(name)) return 'clock';
  if (/read|book|news/i.test(name)) return 'book';
  if (/exercise|strength|workout|gym/i.test(name)) return 'Health/Fitness';
  if (/meditat|mindful|breath|yoga/i.test(name)) return 'lotus';
  if (/music|piano|guitar/i.test(name)) return 'music';
  return kind === 'measure' ? 'clock' : 'Personal Growth';
}

export function HabitIcon({ name, icon, kind }: { name: string; icon?: string; kind?: string }) {
  if (icon) {
    const art = artwork[`./icons/${icon}.png`];
    return <span className="habit-symbol" aria-hidden="true">
      {art ? <img src={art} alt="" width="32" height="32" draggable={false} /> : icon}
    </span>;
  }
  const key = automaticIcon(name, kind);
  return <span className="habit-symbol is-auto" aria-hidden="true">
    {key === 'Health/Fitness' || key === 'Personal Growth'
      ? <SphereSymbol name={key} size={20} />
      : <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd"><path d={shapes[key]} /></svg>}
  </span>;
}
