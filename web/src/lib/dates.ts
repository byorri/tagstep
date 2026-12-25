// Date formatting for the German UI. The calendar rules themselves are in shared/calendar.ts (same code as the server).
import { addDays, isoWeekday, toDate, today } from '../../../shared/calendar.ts';

export {
  addDays,
  holidayName,
  isIsoDate,
  isoWeek,
  isoWeekday,
  mondayOf,
  nextLessonDay,
} from '../../../shared/calendar.ts';

const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

/** Today on this device, as 'YYYY-MM-DD'. */
export const localToday = (): string => today();

export const weekdayName = (date: string) => WEEKDAYS[toDate(date).getUTCDay()];
export const weekdayShort = (date: string) => weekdayName(date).slice(0, 2);
export const monthName = (date: string) => MONTHS[toDate(date).getUTCMonth()];
export const dayNum = (date: string) => toDate(date).getUTCDate();

/** 14.12.2026 */
export const fmtDate = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`;
/** 14.12. */
export const fmtDayMonth = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}.`;
/** Montag, 14. Dezember 2026 */
export const fmtLong = (date: string) =>
  `${weekdayName(date)}, ${dayNum(date)}. ${monthName(date)} ${date.slice(0, 4)}`;
/** Mo 14.12. */
export const fmtShort = (date: string) => `${weekdayShort(date)} ${fmtDayMonth(date)}`;

export function fmtTime(ms: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The next (direction 1) or previous (-1) Monday to Friday. */
export function nextWorkday(date: string, direction: 1 | -1): string {
  let d = addDays(date, direction);
  while (isoWeekday(d) > 5) d = addDays(d, direction);
  return d;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "heute, 08:00", "gestern, 17:00" or "17.12.2026, 14:51", in this device's time zone */
export function fmtMoment(iso: string | null | undefined): string {
  if (!iso) return 'noch nie';
  const d = new Date(iso);
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const now = today();
  const label = day === now ? 'heute' : day === addDays(now, -1) ? 'gestern' : fmtDate(day);
  return `${label}, ${fmtTime(d.getTime())}`;
}

/** "vor 12 Minuten", "vor 3 Stunden", "vor 5 Tagen" */
export function fmtAge(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 1) return 'gerade eben';
  if (min < 60) return `vor ${min} ${min === 1 ? 'Minute' : 'Minuten'}`;
  const h = Math.round(min / 60);
  if (h < 48) return `vor ${h} ${h === 1 ? 'Stunde' : 'Stunden'}`;
  return `vor ${Math.round(h / 24)} Tagen`;
}
