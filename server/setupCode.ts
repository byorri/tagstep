// First setup of a server nobody reaches at localhost (Docker, ADR 0008): the password may then be set from another
// device only with this one-time code. Only someone who can read the server's log or data folder gets it, which is
// what "directly at the server" meant before.
import { randomInt, timingSafeEqual } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SETUP_CODE_FILE = 'einrichtungscode.txt';
// no I, O, 0 or 1: the code is typed from a log; 12 of 32 signs are 60 bits, guessing is also slowed down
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

export function setupCodeMatches(expected: string, given: unknown): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(normalize(expected));
  const b = Buffer.from(normalize(given));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function removeSetupCode(home: string): void {
  rmSync(join(home, SETUP_CODE_FILE), { force: true });
}
