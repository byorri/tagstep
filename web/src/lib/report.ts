// The text of the bug report. Every line is written here from a fixed list; what the reader sees is what leaves.
import { MAX_ERRORS, type NotedError } from '../../../shared/notedErrors.ts';
import { APP_NAME } from '../../../shared/product.ts';
import type { ServerFacts } from '../../../shared/report.ts';
import { fmtTime } from './dates.ts';

export type { ServerFacts };

export type BrowserFacts = {
  name: string;
  width: number;
  height: number;
  dark: boolean;
  https: boolean;
  /** days with changes the server does not have; null: the browser's storage cannot be read */
  unsent: number | null;
  errors: NotedError[];
};

export const PARTS = {
  programm: ['Programm', 'Version, Variante, Betriebssystem'],
  browser: ['Browser', 'Name, Fenstergröße, Design, HTTPS'],
  umfang: ['Umfang', 'nur Anzahlen, keine Inhalte'],
  sicherung: ['Sicherung', 'Zeit und Ergebnis, ohne Ordner'],
  fehler: ['Technische Fehler', 'Zeit, Art, Stelle im Programm'],
} as const;
export type Part = keyof typeof PARTS;

const VARIANT = { windows: 'Windows-App', docker: 'Docker', local: 'aus dem Quellcode' };

/** Name and version from a fixed list; the browser's full identification stays out. */
export function browserName(ua: string): string {
  const [, name, version] =
    [
      ['Edge', /Edg(?:A|iOS)?\/(\d+)/],
      ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/],
      ['Chrome', /(?:Chrome|CriOS)\/(\d+)/],
      ['Safari', /Version\/(\d+).*Safari/],
    ]
      .map(([n, form]) => ['', n, (form as RegExp).exec(ua)?.[1]] as const)
      .find(([, , v]) => v) ?? [];
  if (!name) return 'unbekannt';
  const system = /iPhone|iPad|Android|Windows|Mac OS X|Linux/.exec(ua)?.[0].replace('Mac OS X', 'macOS');
  return `${name} ${version}${system ? `, ${system}` : ''}`;
}

const number = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const two = (n: number) => String(n).padStart(2, '0');
const dayMonth = (d: Date) => `${two(d.getDate())}.${two(d.getMonth() + 1)}.`;
const moment = (at: string | number) => {
  const d = new Date(at);
  return `${dayMonth(d)}${d.getFullYear()}, ${fmtTime(d.getTime())} Uhr`;
};

/** Of server and app together, newest first. */
export const reportErrors = (server: ServerFacts | null, browser: BrowserFacts): NotedError[] =>
  [...(server?.errors ?? []), ...browser.errors].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, MAX_ERRORS);

const NO_SERVER = 'Der Server war nicht erreichbar, seine Angaben fehlen.';

export function reportText(r: {
  happened: string;
  parts: Record<Part, boolean>;
  server: ServerFacts | null;
  browser: BrowserFacts;
  now: number;
}): string {
  const { server, browser } = r;
  const errors = reportErrors(server, browser);
  const body: Record<Part, string[]> = {
    programm: server
      ? [
          `${APP_NAME} ${server.program.version}, ${VARIANT[server.program.deployment]}`,
          `${server.program.os}, Node.js ${server.program.node}`,
        ]
      : [NO_SERVER],
    browser: [
      `${browser.name}, Fenster ${browser.width} × ${browser.height}, ${browser.dark ? 'dunkles' : 'helles'} Design`,
      `HTTPS: ${browser.https ? 'ja' : 'nein'}`,
    ],
    umfang: [
      server
        ? `${number(server.scope.days, 'Tag', 'Tage')}, ${number(server.scope.images, 'Bild', 'Bilder')}, Datenbank ${Math.ceil(server.scope.dbBytes / 1024 / 1024)} MB`
        : NO_SERVER,
      `Ungesendete Änderungen: ${browser.unsent ?? 'nicht feststellbar'}`,
    ],
    sicherung: server ? backupLines(server.backup) : [NO_SERVER],
    fehler: errors.map((e) =>
      [
        `${dayMonth(new Date(e.at))} ${fmtTime(Date.parse(e.at))}`,
        e.area.padEnd('Sicherung'.length),
        e.kind,
        e.route,
        e.place,
        e.count > 1 && `(${e.count}-mal)`,
      ]
        .filter(Boolean)
        .join('  '),
    ),
  };
  const title = (p: Part) => PARTS[p][0].toUpperCase() + (p === 'fehler' ? ` (${errors.length})` : '');
  return [
    `${APP_NAME}-Fehlerbericht\nErstellt: ${moment(r.now)}`,
    ...(r.happened.trim() ? [`WAS PASSIERT IST\n${r.happened.trim()}`] : []),
    ...(Object.keys(PARTS) as Part[]).filter((p) => r.parts[p]).map((p) => [title(p), ...body[p]].join('\n')),
  ].join('\n\n');
}

function backupLines({ local, targets, failed, lastOk }: ServerFacts['backup']): string[] {
  const lines = [
    local
      ? `Auf diesem Server: ${moment(local.at)}, ${local.ok ? 'gelungen' : 'fehlgeschlagen'}`
      : 'Auf diesem Server: noch keine',
  ];
  if (local && !local.ok) lines.push(`Letzter Erfolg: ${local.lastOk ? moment(local.lastOk) : 'noch nie'}`);
  lines.push(`Weitere Ziele: ${targets}${targets ? `, davon fehlgeschlagen: ${failed}` : ''}`);
  if (targets) lines.push(`Letzter Erfolg dort: ${lastOk ? moment(lastOk) : 'noch nie'}`);
  return lines;
}
