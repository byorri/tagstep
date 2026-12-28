// A new password without the old one (ADR 0018). Runs as its own program on the host (scripts/passwort.ts), next to a
// running server or without one. What entitles to it is write access to the data folder, checked by the operating
// system: whoever has that could replace the stored password by hand as well. No route of the server leads here.
import { closeSync, openSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { APP_NAME } from '../shared/product.ts';
import { MIN_PASSWORD_LENGTH, setPassword, verifyPassword } from './auth.ts';
import { getSetting, SCHEMA_VERSION, tx } from './db.ts';

/** The message is meant for the user. Whenever this is thrown, the old password still holds. */
export class ResetError extends Error {}

const NOTHING_CHANGED = 'Es wurde nichts geändert.';
const BUSY = `Die Daten sind gerade belegt, zum Beispiel durch eine Sicherung. ${NOTHING_CHANGED} Bitte noch einmal versuchen.`;
const BUSY_TIMEOUT_MS = 5000;

const noAccess = (file: string) =>
  new ResetError(
    `Dieser Benutzer darf ${file} nicht ändern. ${NOTHING_CHANGED} Bitte mit dem Benutzer ausführen, unter dem ${APP_NAME} läuft.`,
  );

/** Whether this user may set a new password, before one is typed. Changes nothing and creates nothing. */
export function checkResetAccess(home: string, uid = process.getuid?.()): void {
  const file = join(home, 'lernpilot.db');
  try {
    const owner = statSync(file).uid;
    // Not even root on Linux: files that SQLite creates next to the database would lock out the server's user
    if (uid !== undefined && uid !== owner)
      throw new ResetError(
        `Die Daten in ${home} gehören dem Benutzer mit der Nummer ${owner}, dieser Aufruf läuft mit der Nummer ${uid}. ${NOTHING_CHANGED} Bitte als Benutzer ${owner} ausführen, bei Docker mit dem Zusatz -u ${owner}.`,
      );
    closeSync(openSync(file, 'r+')); // asks the system for write access and never creates the file
  } catch (e) {
    throw explained(e, home, file);
  }
  const db = open(home, file);
  db.close();
}

/** Stores the new password and signs out every device, in one transaction. Everything else stays as it is. */
export function resetPassword(home: string, password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH)
    throw new ResetError(`Das Passwort braucht mindestens ${MIN_PASSWORD_LENGTH} Zeichen. ${NOTHING_CHANGED}`);
  checkResetAccess(home);
  const file = join(home, 'lernpilot.db');
  const db = open(home, file);
  try {
    tx(db, () => setPassword(db, password, 'rechner'));
  } catch (e) {
    throw explained(e, home, file);
  } finally {
    db.close();
  }
  // read again from the file: a restore that ran at the same time may have put another database in its place
  const check = open(home, file);
  try {
    const stored = getSetting(check, 'password');
    if (!stored || !verifyPassword(password, stored))
      throw new ResetError(
        'Das neue Passwort wurde nicht übernommen, das bisherige gilt weiter. Läuft gerade eine Wiederherstellung? Danach bitte noch einmal versuchen.',
      );
  } finally {
    check.close();
  }
}

/** Opens the database as it is: no migration, that is up to the server with its copy beforehand. */
function open(home: string, file: string): DatabaseSync {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file);
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}; PRAGMA synchronous = FULL;`);
    const { user_version: schema } = db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (schema === 0) throw new ResetError(`In ${home} liegen noch keine Daten von ${APP_NAME}. ${NOTHING_CHANGED}`);
    if (schema > SCHEMA_VERSION)
      throw new ResetError(
        `Die Daten sind neuer als dieses Programm. ${NOTHING_CHANGED} Bitte die Version von ${APP_NAME} verwenden, die zuletzt lief.`,
      );
    return db;
  } catch (e) {
    db?.close();
    throw explained(e, home, file);
  }
}

/** Turns what the system or SQLite reports into a message that says what to do. */
function explained(e: unknown, home: string, file: string): Error {
  if (e instanceof ResetError) return e;
  const { code, errcode, message } = e as { code?: string; errcode?: number; message: string };
  if (code === 'ENOENT')
    return new ResetError(`In ${home} liegen keine Daten von ${APP_NAME}. Bitte den Datenordner prüfen.`);
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return noAccess(file);
  if (code === 'EBUSY') return new ResetError(BUSY);
  // the low byte is SQLite's primary result code
  switch ((errcode ?? 0) & 0xff) {
    case 5: // SQLITE_BUSY
    case 6: // SQLITE_LOCKED
      return new ResetError(BUSY);
    case 3: // SQLITE_PERM
    case 8: // SQLITE_READONLY
    case 14: // SQLITE_CANTOPEN
      return noAccess(file);
    case 11: // SQLITE_CORRUPT
    case 26: // SQLITE_NOTADB
      return new ResetError(
        `Die Datenbank ${file} ist beschädigt. ${NOTHING_CHANGED} Nichts löschen, sondern eine Sicherung wiederherstellen (siehe Anleitung).`,
      );
    case 13: // SQLITE_FULL
      return new ResetError(`Auf dem Laufwerk von ${home} ist kein Platz mehr frei. ${NOTHING_CHANGED}`);
    default:
      return new ResetError(`Das Passwort ließ sich nicht ändern: ${message}`);
  }
}
