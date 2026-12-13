import type { WeekSummary } from '../../lib/connector/queries';
import { formatMinutes } from '../../lib/day';

/** Export only this week's aggregate data. No screen capture or neighboring notes. */
export function weeklyImage(week: WeekSummary) {
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 952;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image rendering is unavailable. Request the text review.');
  ctx.scale(2, 2);
  const styles = getComputedStyle(document.documentElement);
  const color = (key: string, fallback: string) => styles.getPropertyValue(key).trim() || fallback;
  const bg = color('--palette-bg', '#121416'), text = color('--text', '#e7e5e0');
  const ink = color('--text-muted', '#a6aca9'), accent = color('--accent', '#8fbcaa');
  const panel = color('--palette-surface', '#171a1d');
  const rect = (x: number, y: number, w: number, h: number, fill: string, radius = 6) => {
    ctx.fillStyle = fill;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); ctx.fill();
  };
  const label = (value: string, x: number, y: number, size = 14, fill = ink, max = 220, display = false) => {
    ctx.fillStyle = fill;
    ctx.font = display ? `500 ${size}px Georgia, serif` : `500 ${size}px -apple-system, system-ui`;
    ctx.fillText(value, x, y, max);
  };
  rect(0, 0, 800, 476, bg, 0);
  label('Weekly review', 36, 54, 32, text, 350, true);
  label(week.from + '   –   ' + week.through, 36, 83);
  label(`${week.daysLogged} of 7 days logged`, 618, 53, 14, accent);
  rect(32, 107, 736, 85, panel, 14);
  const marks = [['Time logged', formatMinutes(week.minutes) || '0m'], ['Tasks done', week.tasks.join(' / ')]];
  if (week.habits) marks.push(['Habit check-ins', week.habits.join(' / ')]);
  marks.forEach(([key, value], i) => {
    const x = 56 + i * 732 / marks.length;
    label(key!, x, 135);
    label(value!, x, 171, 27, text, 214, true);
  });
  label('Time by day', 36, 234, 16, text);
  label('Top categories', 488, 234, 16, text);
  const max = Math.max(1, ...week.days.map(d => d.minutes ?? 0));
  week.days.forEach((day, i) => {
    const x = 40 + i * 60;
    const height = Math.max(2, Math.round(132 * (day.minutes ?? 0) / max));
    rect(x, 276, 38, 132, panel);
    if (day.minutes) rect(x, 408 - height, 38, height, accent);
    ctx.textAlign = 'center';
    label(day.path ? formatMinutes(day.minutes ?? 0) || '0m' : '—', x + 19, 395 - height, 12, text, 54);
    label(['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i]!, x + 19, 434, 12);
    ctx.textAlign = 'left';
  });
  if (!week.categories.length) label('No time recorded', 488, 277);
  week.categories.slice(0, 5).forEach((cat, i) => {
    const y = 269 + i * 36;
    rect(488, y - 9, 9, 9, cat.color || accent, 5);
    label(cat.name, 507, y, 14, text, 164);
    ctx.textAlign = 'right'; label(formatMinutes(cat.minutes) || '0m', 760, y, 14, ink, 88); ctx.textAlign = 'left';
  });
  return canvas.toDataURL('image/png').split(',')[1]!;
}
