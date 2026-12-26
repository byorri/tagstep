// Technical errors as the server and the app note them for the bug report: when, what kind, where in the program.
// Never a message, an address asked for, a folder or anything the user wrote.
export type NotedError = {
  at: string;
  area: 'Server' | 'Sicherung' | 'Anzeige';
  kind: string;
  /** file and line in this program */
  place?: string;
  /** method and pattern of the route ('/api/days/:date'), not the address asked for */
  route?: string;
  /** how often in a row */
  count: number;
};

export const MAX_ERRORS = 50;
const text = (v: unknown, form: RegExp) => (typeof v === 'string' && form.test(v) ? v : undefined);

/** A name in the program (TypeError, ENOSPC); anything else could be something the user wrote. */
export const isErrorKind = (v: unknown): v is string => !!text(v, /^[A-Z][A-Za-z0-9_]{1,40}$/);

/** What was kept in a file or in the browser, read back: only entries and fields that have the form noted here. */
export function readNoted(json: string | null): NotedError[] {
  let list: unknown;
  try {
    list = JSON.parse(json ?? '[]');
  } catch {
    return []; // unreadable: noting starts anew
  }
  if (!Array.isArray(list)) return [];
  return list
    .flatMap((e: Partial<Record<keyof NotedError, unknown>> | null): NotedError[] => {
      const at = text(e?.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/);
      const area = text(e?.area, /^(Server|Sicherung|Anzeige)$/) as NotedError['area'] | undefined;
      if (!at || !area || !isErrorKind(e?.kind)) return [];
      const place = text(e.place, /^[\w./-]{1,80}(:\d+){1,2}$/);
      const route = text(e.route, /^[A-Z]{3,7} [\w/:.*?-]{1,80}$/);
      const count = Number.isSafeInteger(e.count) ? Math.max(1, e.count as number) : 1;
      return [{ at, area, kind: e.kind, ...(place && { place }), ...(route && { route }), count }];
    })
    .slice(-MAX_ERRORS);
}

/** Adds an error to the list; the same one again only counts up. */
export function addNoted(list: NotedError[], e: Omit<NotedError, 'at' | 'count'>): NotedError[] {
  const at = new Date().toISOString();
  const last = list.at(-1);
  const again =
    last && last.area === e.area && last.kind === e.kind && last.place === e.place && last.route === e.route;
  return again
    ? [...list.slice(0, -1), { ...last, at, count: last.count + 1 }]
    : [...list, { at, ...e, count: 1 }].slice(-MAX_ERRORS);
}
