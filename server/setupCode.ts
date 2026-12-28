// Codes that show that someone can read the server's data folder. The first password can only be set with one (ADR 0017),
// and while too many wrong passwords block signing in, one lets the owner in all the same (ADR 0022). An address says nothing about who is asking: on the same PC every other user
// account reaches localhost too, and a simple port forwarding makes a request from the network look local.
import { randomInt, timingSafeEqual } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_NAME } from '../shared/product.ts';

export const SETUP_CODE_FILE = 'einrichtungscode.txt';
export const SETUP_PAGE_FILE = 'einrichtung.html';
export const SIGN_IN_CODE_FILE = 'anmeldecode.txt';
// no I, O, 0 or 1: the code is typed from a log; 12 of 32 signs are 60 bits
const SIGNS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const normalize = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

function newCode(): string {
  const signs = Array.from({ length: 12 }, () => SIGNS[randomInt(SIGNS.length)]).join('');
  return `${signs.slice(0, 4)}-${signs.slice(4, 8)}-${signs.slice(8)}`;
}

/** A new code for this start, written to the data folder (readable for the owner only). */
export function newSetupCode(home: string): string {
  const code = newCode();
  writeFileSync(
    join(home, SETUP_CODE_FILE),
    `Einrichtungscode: ${code}\r\n\r\nGilt nur bis zum nächsten Neustart und nur, solange noch kein Passwort festgelegt ist.\r\n`,
    { mode: 0o600 },
  );
  return code;
}

/** A code for signing in while too many wrong passwords block it. It does not replace the password. */
export function newSignInCode(home: string): string {
  const code = newCode();
  writeFileSync(
    join(home, SIGN_IN_CODE_FILE),
    `Anmeldecode: ${code}\r\n\r\nMit diesem Code und deinem Passwort kannst du dich anmelden, obwohl die Anmeldung wegen zu vieler Fehlversuche gesperrt ist.\r\nDie Datei verschwindet, sobald die Sperre vorbei ist.\r\n`,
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

export function codeMatches(expected: string, given: unknown): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(normalize(expected));
  const b = Buffer.from(normalize(given));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function removeCodes(home: string): void {
  for (const file of [SETUP_CODE_FILE, SETUP_PAGE_FILE, SIGN_IN_CODE_FILE]) rmSync(join(home, file), { force: true });
}
