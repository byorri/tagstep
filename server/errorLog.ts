// Internal errors for the bug report: when, what kind, where in the program. Never the message, the address, a path or
// anything the user wrote (any of these may hold notes or names); only values that look like names in the program.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { addNoted, isErrorKind, type NotedError, readNoted } from '../shared/notedErrors.ts';
import { ROOT } from './version.ts';

export const ERROR_FILE = 'technische-fehler.json';
const HERE = [pathToFileURL(ROOT).href, ROOT, ROOT.replaceAll('\\', '/')].map((p) => p.replace(/[\\/]+$/, ''));

function placeOf(stack: string): string | undefined {
  for (const line of stack.split('\n')) {
    const root = /^\s+at /.test(line) && HERE.find((p) => line.includes(p));
    if (!root) continue;
    // whole paths inside the program folder only: what stands before it may be the user's own folders
    const place = /^[\\/]((?:server|shared|scripts)[\w\\/-]*\.ts:\d+)/.exec(
      line.slice(line.indexOf(root) + root.length),
    );
    if (place) return place[1].replaceAll('\\', '/');
  }
}

export function notedErrors(home: string): NotedError[] {
  try {
    return readNoted(readFileSync(join(home, ERROR_FILE), 'utf8'));
  } catch {
    return []; // none yet
  }
}

export function noteError(home: string, area: NotedError['area'], err: unknown, route?: string): void {
  const e = err instanceof Error ? (err as NodeJS.ErrnoException) : null;
  const kind = [e?.code, e?.name].find(isErrorKind) ?? 'Error';
  const place = e?.stack && placeOf(e.stack);
  const entry = { area, kind, ...(place && { place }), ...(route && { route }) };
  console.error(`[Fehler] ${new Date().toISOString()} ${Object.values(entry).join(' ')}`);
  const file = join(home, ERROR_FILE);
  try {
    writeFileSync(`${file}.tmp`, JSON.stringify(addNoted(notedErrors(home), entry), null, 1));
    renameSync(`${file}.tmp`, file);
  } catch {
    // a full disk must not turn one error into two; the line above is in the server's output
  }
}
