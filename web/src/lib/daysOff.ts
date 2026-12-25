// Days marked in the app as holiday, vacation, sick or free: the next lesson day for a question skips them.
// Kept on the device too, so a question written offline gets the same date.
import { ApiError, api } from '../api.ts';
import { SAVED_EVENT } from './events.ts';

const KEY = 'lp-days-off';

function stored(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((d): d is string => typeof d === 'string') : [];
  } catch (e) {
    if (e instanceof SyntaxError) return []; // a damaged copy is fetched again
    throw e;
  }
}

let dates: ReadonlySet<string> = new Set(stored());

export const daysOff = (): ReadonlySet<string> => dates;

/** After login, after every save (a day's status may have changed) and after every reconnect. */
function refreshDaysOff(): void {
  api<{ dates: string[] }>('/api/days-off')
    .then((r) => {
      dates = new Set(r.dates);
      localStorage.setItem(KEY, JSON.stringify(r.dates));
    })
    .catch((e) => {
      // offline or logged out the stored list stays; the next save or reconnect fetches it again
      if (e instanceof ApiError && (e.status === 0 || e.status === 401)) return;
      console.error('Freie Tage nicht geladen:', e);
    });
}

let listening = false;

/** Starts keeping the list current; only after login, so a logged-out start asks the server nothing. */
export function watchDaysOff(): void {
  refreshDaysOff();
  if (listening) return;
  listening = true;
  window.addEventListener(SAVED_EVENT, refreshDaysOff);
  window.addEventListener('online', refreshDaysOff);
}
