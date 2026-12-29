// Dates in Obsidian's format strings (moment.js tokens), for periodic note names and templates.
// Dates here are local calendar days: a Date at local midnight.

export const MONTHS: readonly string[] = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const WEEKDAYS: readonly string[] = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const day = (year: number, month: number, date: number) => new Date(year, month, date);
export const addDays = (date: Date, days: number) => day(date.getFullYear(), date.getMonth(), date.getDate() + days);
export const addMonths = (date: Date, months: number) => day(date.getFullYear(), date.getMonth() + months, 1);
export const sameDay = (a: Date, b: Date) => a.getTime() === b.getTime();
export const today = () => {
  const now = new Date();
  return day(now.getFullYear(), now.getMonth(), now.getDate());
};

/** Monday of the ISO week the date falls in. */
export const startOfWeek = (date: Date) => addDays(date, -((date.getDay() + 6) % 7));
export const startOfMonth = (date: Date) => day(date.getFullYear(), date.getMonth(), 1);

/** ISO 8601: weeks start on Monday, and week 1 holds the year's first Thursday. */
export function isoWeek(date: Date): { year: number; week: number } {
  const thursday = addDays(startOfWeek(date), 3);
  const year = thursday.getFullYear();
  const week = Math.floor(Math.round((thursday.getTime() - day(year, 0, 1).getTime()) / 86_400_000) / 7) + 1;
  return { year, week };
}

/** Moment's default locale weeks: they start on Sunday, and week 1 holds January 1st. */
function localeWeek(date: Date): { year: number; week: number } {
  const saturday = addDays(date, 6 - date.getDay());
  const year = saturday.getFullYear();
  const week = Math.floor(Math.round((saturday.getTime() - day(year, 0, 1).getTime()) / 86_400_000) / 7) + 1;
  return { year, week };
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

// Longest first, so `MMMM` wins over `MM`. `[...]` is literal text.
const TOKENS = /\[[^\]]*\]|YYYY|GGGG|gggg|YY|GG|gg|MMMM|MMM|MM|Mo|M|DDDD|DD|Do|D|dddd|ddd|dd|d|WW|W|ww|w|HH|H|hh|h|mm|ss|A|a/g;

/** Formats a date with moment.js tokens, as Obsidian names daily notes. English names only. */
export function formatDate(date: Date, format: string): string {
  if (format === 'YYYY-MM-DD') {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  let iso: { year: number; week: number } | undefined;
  let local: { year: number; week: number } | undefined;
  const getIso = () => (iso ??= isoWeek(date));
  const getLocal = () => (local ??= localeWeek(date));
  const hours12 = date.getHours() % 12 || 12;
  return format.replace(TOKENS, (token) => {
    switch (token) {
      case 'YYYY': return String(date.getFullYear());
      case 'YY': return pad(date.getFullYear() % 100);
      case 'GGGG': return String(getIso().year);
      case 'GG': return pad(getIso().year % 100);
      case 'gggg': return String(getLocal().year);
      case 'gg': return pad(getLocal().year % 100);
      case 'MMMM': return MONTHS[date.getMonth()] ?? '';
      case 'MMM': return (MONTHS[date.getMonth()] ?? '').slice(0, 3);
      case 'MM': return pad(date.getMonth() + 1);
      case 'Mo': return ordinal(date.getMonth() + 1);
      case 'M': return String(date.getMonth() + 1);
      case 'DDDD': return pad(Math.round((date.getTime() - day(date.getFullYear(), 0, 1).getTime()) / 86_400_000) + 1, 3);
      case 'DD': return pad(date.getDate());
      case 'Do': return ordinal(date.getDate());
      case 'D': return String(date.getDate());
      case 'dddd': return WEEKDAYS[date.getDay()] ?? '';
      case 'ddd': return (WEEKDAYS[date.getDay()] ?? '').slice(0, 3);
      case 'dd': return (WEEKDAYS[date.getDay()] ?? '').slice(0, 2);
      case 'd': return String(date.getDay());
      case 'WW': return pad(getIso().week);
      case 'W': return String(getIso().week);
      case 'ww': return pad(getLocal().week);
      case 'w': return String(getLocal().week);
      case 'HH': return pad(date.getHours());
      case 'H': return String(date.getHours());
      case 'hh': return pad(hours12);
      case 'h': return String(hours12);
      case 'mm': return pad(date.getMinutes());
      case 'ss': return pad(date.getSeconds());
      case 'A': return date.getHours() < 12 ? 'AM' : 'PM';
      case 'a': return date.getHours() < 12 ? 'am' : 'pm';
      default: return token.slice(1, -1);
    }
  });
}

// How many digits each numeric token has when it is padded; the rest take one or two.
const WIDTH: Record<string, string> = { YYYY: '4', GGGG: '4', gggg: '4', YY: '2', GG: '2', gg: '2', MM: '2', DD: '2', DDDD: '3', WW: '2', ww: '2', HH: '2', hh: '2', mm: '2', ss: '2', d: '1' };

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface CompiledDateFormat {
  readonly regex: RegExp;
  readonly fields: readonly string[];
  readonly startsWithDigit: boolean;
  readonly hasSlash: boolean;
}

const compiledFormats = new Map<string, CompiledDateFormat>();

function compileDateFormat(format: string): CompiledDateFormat {
  const cached = compiledFormats.get(format);
  if (cached) return cached;
  const fields: string[] = [];
  let pattern = '';
  let last = 0;
  let startsWithDigit = false;
  let seenFirst = false;
  for (const match of format.matchAll(TOKENS)) {
    const token = match[0];
    const literal = format.slice(last, match.index);
    if (!seenFirst && literal.length > 0) {
      seenFirst = true;
      const c = literal.charCodeAt(0);
      startsWithDigit = c >= 48 && c <= 57;
    }
    pattern += escape(literal);
    last = match.index + token.length;
    if (token.startsWith('[')) {
      const inner = token.slice(1, -1);
      if (!seenFirst && inner.length > 0) {
        seenFirst = true;
        const c = inner.charCodeAt(0);
        startsWithDigit = c >= 48 && c <= 57;
      }
      pattern += escape(inner);
      continue;
    }
    fields.push(token);
    if (/^(MMMM|MMM|dddd|ddd|dd)$/.test(token)) {
      if (!seenFirst) seenFirst = true;
      pattern += '([A-Za-z]+)';
    } else if (/^(Mo|Do)$/.test(token)) {
      if (!seenFirst) { seenFirst = true; startsWithDigit = true; }
      pattern += '(\\d{1,2}(?:st|nd|rd|th))';
    } else if (/^(A|a)$/.test(token)) {
      if (!seenFirst) seenFirst = true;
      pattern += '([AaPp][Mm])';
    } else {
      if (!seenFirst) { seenFirst = true; startsWithDigit = true; }
      // Fixed widths, so names without separators (YYYYMMDD) split the way they were made.
      pattern += `(\\d{${WIDTH[token] ?? '1,2'}})`;
    }
  }
  pattern += escape(format.slice(last));
  const compiled: CompiledDateFormat = {
    regex: new RegExp(`^${pattern}$`),
    fields,
    startsWithDigit,
    hasSlash: format.includes('/'),
  };
  if (compiledFormats.size < 256) compiledFormats.set(format, compiled);
  return compiled;
}

/**
 * Reads a note name back into the day it stands for, or `undefined`. A week name gives its
 * Monday and a month name its first day. A name only counts when formatting that day gives the
 * same name back, so `31.02.2026` or a stray `2026-W60` never pass.
 */
export function parseDate(text: string, format: string): Date | undefined {
  if (!text) return undefined;
  if (format === 'YYYY-MM-DD') {
    if (text.length !== 10 || text.charCodeAt(4) !== 45 || text.charCodeAt(7) !== 45) return undefined;
    const y0 = text.charCodeAt(0) - 48, y1 = text.charCodeAt(1) - 48, y2 = text.charCodeAt(2) - 48, y3 = text.charCodeAt(3) - 48;
    const m0 = text.charCodeAt(5) - 48, m1 = text.charCodeAt(6) - 48;
    const d0 = text.charCodeAt(8) - 48, d1 = text.charCodeAt(9) - 48;
    if (
      (y0 | y1 | y2 | y3 | m0 | m1 | d0 | d1) < 0
      || y0 > 9 || y1 > 9 || y2 > 9 || y3 > 9 || m0 > 9 || m1 > 9 || d0 > 9 || d1 > 9
    ) {
      return undefined;
    }
    const year = y0 * 1000 + y1 * 100 + y2 * 10 + y3;
    const month = m0 * 10 + m1;
    const dateNum = d0 * 10 + d1;
    if (month < 1 || month > 12 || dateNum < 1 || dateNum > 31) return undefined;
    const result = day(year, month - 1, dateNum);
    return result.getFullYear() === year && result.getMonth() === month - 1 && result.getDate() === dateNum ? result : undefined;
  }
  if (format === 'YYYY-MM') {
    if (text.length !== 7 || text.charCodeAt(4) !== 45) return undefined;
    const y0 = text.charCodeAt(0) - 48, y1 = text.charCodeAt(1) - 48, y2 = text.charCodeAt(2) - 48, y3 = text.charCodeAt(3) - 48;
    const m0 = text.charCodeAt(5) - 48, m1 = text.charCodeAt(6) - 48;
    if ((y0 | y1 | y2 | y3 | m0 | m1) < 0 || y0 > 9 || y1 > 9 || y2 > 9 || y3 > 9 || m0 > 9 || m1 > 9) return undefined;
    const year = y0 * 1000 + y1 * 100 + y2 * 10 + y3;
    const month = m0 * 10 + m1;
    if (month < 1 || month > 12) return undefined;
    return day(year, month - 1, 1);
  }
  if (format === 'gggg-[W]ww' || format === 'GGGG-[W]WW') {
    if (text.length !== 8 || text.charCodeAt(4) !== 45 || text.charCodeAt(5) !== 87) return undefined;
  }
  const compiled = compileDateFormat(format);
  if (compiled.startsWithDigit) {
    const c = text.charCodeAt(0);
    if (c < 48 || c > 57) return undefined;
  }
  if (!compiled.hasSlash && text.includes('/')) return undefined;
  const { regex, fields } = compiled;
  const match = regex.exec(text);
  if (!match) return undefined;

  const value = new Map<string, number>();
  fields.forEach((token, i) => {
    const raw = match[i + 1] ?? '';
    if (token === 'MMMM' || token === 'MMM') {
      value.set('M', MONTHS.findIndex((name) => name.toLowerCase().startsWith(raw.toLowerCase())) + 1);
    } else if (/^\d/.test(raw)) {
      value.set(token === 'MM' || token === 'Mo' ? 'M' : token === 'DD' || token === 'Do' ? 'D' : token, parseInt(raw, 10));
    }
  });
  const twoDigit = (long: string, short: string) => value.get(long) ?? (value.has(short) ? 2000 + (value.get(short) ?? 0) : undefined);
  const year = twoDigit('YYYY', 'YY');
  const month = value.get('M');
  const date = value.get('D');
  const isoYear = twoDigit('GGGG', 'GG');
  const week = value.get('WW') ?? value.get('W');
  const localYear = twoDigit('gggg', 'gg');
  const localWeek = value.get('ww') ?? value.get('w');
  const dayOfYear = value.get('DDDD');

  let result: Date | undefined;
  if (year !== undefined && month && date !== undefined) result = day(year, month - 1, date);
  else if (isoYear !== undefined && week !== undefined) result = addDays(startOfWeek(day(isoYear, 0, 4)), (week - 1) * 7);
  // A locale week runs Sunday to Saturday; its Monday stands for it, as the calendar's rows do.
  else if (localYear !== undefined && localWeek !== undefined) {
    const firstSunday = addDays(day(localYear, 0, 1), -day(localYear, 0, 1).getDay());
    result = addDays(firstSunday, (localWeek - 1) * 7 + 1);
  }
  else if (year !== undefined && month) result = day(year, month - 1, 1);
  else if (year !== undefined && dayOfYear !== undefined) result = day(year, 0, dayOfYear);
  return result && formatDate(result, format) === text ? result : undefined;
}

/** Six weeks of days, Monday first, that show a month in a calendar. */
export function monthGrid(month: Date): Date[][] {
  const first = startOfWeek(startOfMonth(month));
  return Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, i) => addDays(first, week * 7 + i)));
}
