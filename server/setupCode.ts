// The first password can only be set with this one-time code (ADR 0017). Only someone who can read the server's
// output or its data folder gets it. An address says nothing about who is asking: on the same PC every other user
// account reaches localhost too, and a simple port forwarding makes a request from the network look local.
import { randomInt, timingSafeEqual } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_NAME } from '../shared/product.ts';

export const SETUP_CODE_FILE = 'einrichtungscode.txt';
export const SETUP_PAGE_FILE = 'einrichtung.html';
// no I, O, 0 or 1: the code is typed from a log; 12 of 32 signs are 60 bits
const SIGNS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const normalize = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** A new code for this start, written to the data folder (readable for the owner only). */
export function newSetupCode(home: string): string {
  const signs = Array.from({ length: 12 }, () => SIGNS[randomInt(SIGNS.length)]).join('');
  const code = `${signs.slice(0, 4)}-${signs.slice(4, 8)}-${signs.slice(8)}`;
  writeFileSync(
    join(home, SETUP_CODE_FILE),
    `Einrichtungscode: ${code}\r\n\r\nGilt nur bis zum nächsten Neustart und nur, solange noch kein Passwort festgelegt ist.\r\n`,
    { mode: 0o600 },
  );
  return code;
}

/**
 * The Windows app opens this page first, and it goes on to the server with the code behind the #: nobody has to type it,
 * and it is in no command line, which other accounts may be able to read.
 */
export function writeSetupPage(home: string, port: number, code: string): void {
  const url = `http://localhost:${port}/#einrichtung=${code}`;
  writeFileSync(
    join(home, SETUP_PAGE_FILE),
    `<!doctype html><meta charset="utf-8"><title>${APP_NAME}</title><meta http-equiv="refresh" content="0;url=${url}">\r\n`,
    { mode: 0o600 },
  );
}

export function setupCodeMatches(expected: string, given: unknown): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(normalize(expected));
  const b = Buffer.from(normalize(given));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function removeSetupCode(home: string): void {
  for (const file of [SETUP_CODE_FILE, SETUP_PAGE_FILE]) rmSync(join(home, file), { force: true });
}
