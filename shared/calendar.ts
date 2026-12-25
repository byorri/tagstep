// Date helpers on plain 'YYYY-MM-DD' strings, computed in UTC so the server time zone never shifts a day.

export type IsoDate = string;

const DAY_MS = 86_400_000;

export function isIsoDate(s: unknown): s is IsoDate {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function toDate(s: IsoDate): Date {
  return new Date(s + 'T00:00:00Z');
}

export function fromDate(d: Date): IsoDate {
  return d.toISOString().slice(0, 10);
}

export function addDays(s: IsoDate, n: number): IsoDate {
  return fromDate(new Date(toDate(s).getTime() + n * DAY_MS));
}

/** Local calendar date of the machine (Europe/Berlin on the server). */
export function today(now = new Date()): IsoDate {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 1 = Monday … 7 = Sunday */
export function isoWeekday(s: IsoDate): number {
  return ((toDate(s).getUTCDay() + 6) % 7) + 1;
}

export function mondayOf(s: IsoDate): IsoDate {
  return addDays(s, 1 - isoWeekday(s));
}

/** ISO 8601 week: the week belongs to the year that contains its Thursday. */
export function isoWeek(s: IsoDate): { year: number; week: number } {
  const thursday = addDays(s, 4 - isoWeekday(s));
  const year = Number(thursday.slice(0, 4));
  const jan1 = toDate(`${year}-01-01`).getTime();
  const week = Math.floor((toDate(thursday).getTime() - jan1) / DAY_MS / 7) + 1;
  return { year, week };
}

/** Monday of ISO week `week` in ISO year `year`. */
export function mondayOfIsoWeek(year: number, week: number): IsoDate {
  const jan4 = `${year}-01-04`;
  return addDays(mondayOf(jan4), (week - 1) * 7);
}

/** Easter Sunday (Gregorian, anonymous algorithm). */
export function easterSunday(year: number): IsoDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Statutory public holidays in North Rhine-Westphalia. */
export function holidaysNrw(year: number): Map<IsoDate, string> {
  const e = easterSunday(year);
  const list: [IsoDate, string][] = [
    [`${year}-01-01`, 'Neujahr'],
    [addDays(e, -2), 'Karfreitag'],
    [addDays(e, 1), 'Ostermontag'],
    [`${year}-05-01`, 'Tag der Arbeit'],
    [addDays(e, 39), 'Christi Himmelfahrt'],
    [addDays(e, 50), 'Pfingstmontag'],
    [addDays(e, 60), 'Fronleichnam'],
    [`${year}-10-03`, 'Tag der Deutschen Einheit'],
    [`${year}-11-01`, 'Allerheiligen'],
    [`${year}-12-25`, '1. Weihnachtstag'],
    [`${year}-12-26`, '2. Weihnachtstag'],
  ];
  return new Map(list.sort((x, y) => x[0].localeCompare(y[0])));
}

export function holidayName(s: IsoDate): string | undefined {
  return holidaysNrw(Number(s.slice(0, 4))).get(s);
}

/**
 * The next day after `from` that can be a lesson day: Monday to Friday, no public holiday in NRW and none of
 * `daysOff` (days marked as holiday, vacation, sick or free in the app). School holidays that nobody marked
 * are not known; a question due on such a day simply stays due until it is answered.
 */
export function nextLessonDay(from: IsoDate, daysOff: ReadonlySet<string> = new Set()): IsoDate {
  let d = addDays(from, 1);
  while (isoWeekday(d) > 5 || holidayName(d) || daysOff.has(d)) d = addDays(d, 1);
  return d;
}
