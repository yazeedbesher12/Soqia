// Date and hour helpers. Weeks start on Saturday (day 0) as in the municipality's schedules.

export const MONTHS_AR = [
  'كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران',
  'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول',
];

export const DAYS_AR = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];

export const HOURS_PER_WEEK = 168;

export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

export function fmtISO(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(s: string, n: number): string {
  const d = parseDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmtISO(d);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / 86_400_000);
}

/** Saturday on or before the date. */
export function weekStartOf(s: string): string {
  const d = parseDate(s);
  const dow = d.getUTCDay(); // 0 Sun .. 6 Sat
  const back = (dow + 1) % 7;
  return addDays(s, -back);
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

export function monthLabel(month: string, withYear = true): string {
  const [y, m] = month.split('-').map(Number);
  return withYear ? `${MONTHS_AR[m - 1]} ${y}` : MONTHS_AR[m - 1];
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** "5–11 كانون الأول" or "28 تشرين الثاني – 4 كانون الأول". */
export function weekRangeLabel(weekStart: string): string {
  const a = parseDate(weekStart);
  const b = parseDate(addDays(weekStart, 6));
  if (a.getUTCMonth() === b.getUTCMonth()) {
    return `${a.getUTCDate()}–${b.getUTCDate()} ${MONTHS_AR[b.getUTCMonth()]}`;
  }
  return `${a.getUTCDate()} ${MONTHS_AR[a.getUTCMonth()]} – ${b.getUTCDate()} ${MONTHS_AR[b.getUTCMonth()]}`;
}

export function dateLabel(date: string): string {
  const d = parseDate(date);
  return `${d.getUTCDate()} ${MONTHS_AR[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function hh(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const whole = Math.floor(h);
  const min = Math.round((h - whole) * 60);
  return `${String(whole).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** Week-hour (0..168) to "الأحد 22:00". */
export function weekHourLabel(t: number): string {
  const tt = ((t % HOURS_PER_WEEK) + HOURS_PER_WEEK) % HOURS_PER_WEEK;
  return `${DAYS_AR[Math.floor(tt / 24)]} ${hh(tt % 24)}`;
}

/** Is week-hour t inside the low-demand window (which may wrap midnight)? */
export function inWindow(t: number, start: number, end: number): boolean {
  const h = ((t % 24) + 24) % 24;
  return start <= end ? h >= start && h < end : h >= start || h < end;
}

/** Hours of [a,b) that fall in the daily window. */
export function hoursInWindow(a: number, b: number, start: number, end: number): number {
  let n = 0;
  for (let t = a; t < b; t += 0.5) if (inWindow(t, start, end)) n += 0.5;
  return n;
}

export function parseHour(s: string | number): number {
  if (typeof s === 'number') return s;
  const m = String(s).trim().match(/^(\d{1,2})(?::(\d{2}))?/);
  if (!m) return NaN;
  return Number(m[1]) + (m[2] ? Number(m[2]) / 60 : 0);
}

const DAY_ALIASES: Record<string, number> = {
  'السبت': 0, 'سبت': 0, sat: 0, saturday: 0,
  'الأحد': 1, 'الاحد': 1, 'أحد': 1, sun: 1, sunday: 1,
  'الاثنين': 2, 'الإثنين': 2, 'اثنين': 2, mon: 2, monday: 2,
  'الثلاثاء': 3, 'ثلاثاء': 3, tue: 3, tuesday: 3,
  'الأربعاء': 4, 'الاربعاء': 4, 'أربعاء': 4, wed: 4, wednesday: 4,
  'الخميس': 5, 'خميس': 5, thu: 5, thursday: 5,
  'الجمعة': 6, 'جمعة': 6, fri: 6, friday: 6,
};

export function parseDay(s: string | number): number {
  if (typeof s === 'number') return s;
  const k = String(s).trim().toLowerCase();
  if (k in DAY_ALIASES) return DAY_ALIASES[k];
  const n = Number(k);
  return Number.isFinite(n) && n >= 0 && n <= 6 ? n : NaN;
}
