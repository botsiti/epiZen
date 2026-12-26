import { addDays, day, isoWeek, startOfWeek } from './dates';
import type { Period } from './periodic';

export type DateOrder = 'dmy' | 'mdy';
export interface PeriodDate { period: Period; date: Date }

function calendarDate(year: number, month: number, date = 1): Date | undefined {
  const result = day(year, month - 1, date);
  return year >= 1000 && result.getFullYear() === year && result.getMonth() === month - 1 && result.getDate() === date ? result : undefined;
}

const MONTH_NAMES = new Map<string, number>();
const ASCII_MONTH_PREFIX3 = new Set<number>();
for (const locale of ['en', 'ru']) {
  for (let month = 0; month < 12; month++) {
    for (const width of ['long', 'short'] as const) {
      for (const withDay of [false, true]) {
        const parts = new Intl.DateTimeFormat(locale, { month: width, ...(withDay ? { day: 'numeric' as const } : {}) }).formatToParts(day(2026, month, 1));
        const name = parts.find((part) => part.type === 'month')?.value.toLowerCase().replace(/\.$/, '');
        if (name) {
          MONTH_NAMES.set(name, month + 1);
          if (name.length >= 3 && name.charCodeAt(0) < 128 && name.charCodeAt(1) < 128 && name.charCodeAt(2) < 128) {
            ASCII_MONTH_PREFIX3.add((name.charCodeAt(0) << 16) | (name.charCodeAt(1) << 8) | name.charCodeAt(2));
          }
        }
      }
    }
  }
}
const monthNumber = (name: string) => MONTH_NAMES.get(name.toLowerCase());

const WEEKS_RE = /(?<!\d)(\d{4})[- ._/]*W(\d{1,2})(?!\d)/gi;
const YMD_RE = /(?<!\d)(\d{4})[-._/ ](\d{1,2})[-._/ ](\d{1,2})(?!\d)/g;
const COMPACT_RE = /(?<!\d)(\d{4})(\d{2})(\d{2})(?!\d)/g;
const LOCAL_RE = /(?<!\d)(\d{1,2})[-._/ ](\d{1,2})[-._/ ](\d{4}|\d{2})(?!\d)/g;
const WORDS_RE = /(?<![\p{L}\d])(\d{1,2})(?:st|nd|rd|th)?[ ._/-]+([\p{L}]+)[ ._,/-]+(\d{4})(?!\d)|(?<![\p{L}\d])([\p{L}]+)[ ._/-]+(\d{1,2})(?:st|nd|rd|th)?[ ._,/-]+(\d{4})(?!\d)/gu;
const MONTHS_RE = /(?<!\d)(\d{4})[-._/ ](\d{1,2})(?!\d)|(?<!\d)(\d{1,2})[._/ -](\d{4}|\d{2})(?!\d)/g;
const NAMED_MONTHS_RE = /(?<!\p{L})([\p{L}]+)[ ._,/-]+(\d{4})(?!\d)|(?<!\d)(\d{4})[ ._,/-]+([\p{L}]+)/gu;
const WORD_TOKEN_RE = /[\p{L}]+/gu;

function uniquePeriod(period: Period, dates: (Date | undefined)[]): PeriodDate | undefined {
  if (dates.some((date) => !date)) return undefined;
  let firstTime: number | undefined;
  for (const date of dates) {
    const time = date?.getTime();
    if (time === undefined) return undefined;
    if (firstTime === undefined) firstTime = time;
    else if (firstTime !== time) return undefined;
  }
  return firstTime !== undefined ? { period, date: new Date(firstTime) } : undefined;
}

function containsKnownMonthName(input: string, hasNonAscii: boolean): boolean {
  if (!hasNonAscii) {
    let start = -1;
    const len = input.length;
    for (let i = 0; i <= len; i += 1) {
      const c = i < len ? input.charCodeAt(i) : 0;
      const isLetter = (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
      if (isLetter) {
        if (start === -1) start = i;
      } else if (start !== -1) {
        const wLen = i - start;
        if (wLen >= 3 && wLen <= 9) {
          const p3 = ((input.charCodeAt(start) | 32) << 16)
            | ((input.charCodeAt(start + 1) | 32) << 8)
            | (input.charCodeAt(start + 2) | 32);
          if (ASCII_MONTH_PREFIX3.has(p3) && MONTH_NAMES.has(input.slice(start, i).toLowerCase())) return true;
        }
        start = -1;
      }
    }
    return false;
  }
  WORD_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WORD_TOKEN_RE.exec(input)) !== null) {
    if (MONTH_NAMES.has(m[0].toLowerCase())) return true;
  }
  return false;
}

// Names are evidence, not JavaScript Date strings: no rollover, timezone conversion or locale guessing.
// Text around a date is fine; two different dates in one name need the user's help.
export function dateInName(name: string, order: DateOrder): PeriodDate | undefined {
  const len = name.length;
  if (len < 4) return undefined;

  // Single linear scan to fast-reject non-dated filenames without regex or NFC normalization work.
  let digitCount = 0;
  let digitGroups = 0;
  let currentRun = 0;
  let maxDigitRun = 0;
  let hasAdjDigitSep = false;
  let hasW = false;
  let hasLetters = false;
  let hasNonAscii = false;

  for (let i = 0; i < len; i += 1) {
    const c = name.charCodeAt(i);
    if (c >= 48 && c <= 57) {
      digitCount += 1;
      if (currentRun === 0) {
        digitGroups += 1;
        if (i >= 2) {
          const prev = name.charCodeAt(i - 1);
          const prev2 = name.charCodeAt(i - 2);
          if (
            prev2 >= 48 && prev2 <= 57
            && (prev === 45 || prev === 46 || prev === 95 || prev === 47 || prev === 32)
          ) {
            hasAdjDigitSep = true;
          }
        }
      }
      currentRun += 1;
      if (currentRun > maxDigitRun) maxDigitRun = currentRun;
    } else {
      currentRun = 0;
      if (c >= 128) {
        hasNonAscii = true;
        hasLetters = true;
      } else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
        hasLetters = true;
        if (c === 87 || c === 119) hasW = true;
      }
    }
  }

  // Every supported date/week/month format requires at least 3 digits (e.g. "1-26" or "2026-W1").
  if (digitCount < 3) return undefined;

  // If there is no `\d[-._/ ]\d` adjacency, no 8-digit compact run, and no `W` week marker,
  // only named month patterns (which require a 4-digit year + known month word) can match.
  if (!hasAdjDigitSep && maxDigitRun < 8 && !(hasW && digitCount >= 5 && maxDigitRun >= 4)) {
    if (maxDigitRun < 4 || !hasLetters) return undefined;
    const input = hasNonAscii ? name.normalize('NFC') : name;
    if (!containsKnownMonthName(input, hasNonAscii)) return undefined;
    if (digitGroups >= 2) {
      const words = [...input.matchAll(WORDS_RE)];
      const namedDays = words.filter((m) => monthNumber(m[2] ?? m[4] ?? '') !== undefined);
      if (namedDays.length) {
        return uniquePeriod('day', namedDays.map((m) => calendarDate(Number(m[3] ?? m[6]), monthNumber(m[2] ?? m[4] ?? '') ?? 0, Number(m[1] ?? m[5]))));
      }
    }
    const namedMonths = [...input.matchAll(NAMED_MONTHS_RE)]
      .filter((m) => monthNumber(m[1] ?? m[4] ?? '') !== undefined);
    if (!namedMonths.length) return undefined;
    return uniquePeriod('month', namedMonths.map((m) => calendarDate(Number(m[2] ?? m[3]), monthNumber(m[1] ?? m[4] ?? '') ?? 0)));
  }

  const input = hasNonAscii ? name.normalize('NFC') : name;

  if (hasW && digitCount >= 5 && maxDigitRun >= 4) {
    const weeks = [...input.matchAll(WEEKS_RE)];
    if (weeks.length) {
      return uniquePeriod('week', weeks.map((match) => {
        const year = Number(match[1]), week = Number(match[2]);
        const date = addDays(startOfWeek(day(year, 0, 4)), (week - 1) * 7);
        const iso = isoWeek(date);
        return iso.year === year && iso.week === week ? date : undefined;
      }));
    }
  }

  const ymd = hasAdjDigitSep && digitGroups >= 3 && maxDigitRun >= 4 ? [...input.matchAll(YMD_RE)] : [];
  const compact = maxDigitRun >= 8 ? [...input.matchAll(COMPACT_RE)] : [];
  if (ymd.length || compact.length) {
    return uniquePeriod('day', [...ymd, ...compact].map((match) => calendarDate(Number(match[1]), Number(match[2]), Number(match[3]))));
  }

  if (hasAdjDigitSep && digitGroups >= 3) {
    const local = [...input.matchAll(LOCAL_RE)];
    if (local.length) {
      return uniquePeriod('day', local.map((match) => {
        const a = Number(match[1]), b = Number(match[2]), y = Number(match[3]);
        const dmy = a > 12 || (b <= 12 && order === 'dmy');
        return calendarDate(y < 100 ? y + 2000 : y, dmy ? b : a, dmy ? a : b);
      }));
    }
  }

  let hasMonthName: boolean | undefined;
  if (hasLetters && maxDigitRun >= 4 && digitGroups >= 2) {
    hasMonthName = containsKnownMonthName(input, hasNonAscii);
    if (hasMonthName) {
      const words = [...input.matchAll(WORDS_RE)];
      const namedDays = words.filter((m) => monthNumber(m[2] ?? m[4] ?? '') !== undefined);
      if (namedDays.length) {
        return uniquePeriod('day', namedDays.map((m) => calendarDate(Number(m[3] ?? m[6]), monthNumber(m[2] ?? m[4] ?? '') ?? 0, Number(m[1] ?? m[5]))));
      }
    }
  }

  if (hasAdjDigitSep && digitGroups >= 2) {
    const months = [...input.matchAll(MONTHS_RE)];
    if (months.length) {
      return uniquePeriod('month', months.map((m) => {
        const year = Number(m[1] ?? m[4]);
        return calendarDate(year < 100 ? 2000 + year : year, Number(m[2] ?? m[3]));
      }));
    }
  }

  if (hasLetters && maxDigitRun >= 4) {
    if (hasMonthName === undefined) hasMonthName = containsKnownMonthName(input, hasNonAscii);
    if (hasMonthName) {
      const namedMonths = [...input.matchAll(NAMED_MONTHS_RE)]
        .filter((m) => monthNumber(m[1] ?? m[4] ?? '') !== undefined);
      if (namedMonths.length) {
        return uniquePeriod('month', namedMonths.map((m) => calendarDate(Number(m[2] ?? m[3]), monthNumber(m[1] ?? m[4] ?? '') ?? 0)));
      }
    }
  }

  return undefined;
}
