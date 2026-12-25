// The backup file to download and take along (Windows to Docker and back): a backup folder as one ZIP (ADR 0010).
//   manifest.json                 what it holds, checksum of the database
//   LIESMICH.txt                  how to restore
//   db/lernpilot-<time>.sqlite    the data without sign-ins, password hash and backup status
//   files/<sha256>.<ext>          every image and attachment the data refers to
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Writable } from 'node:stream';
import { strToU8, Unzip, UnzipInflate, UnzipPassThrough, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { APP_NAME } from '../shared/product.ts';
import { type BackupContent, backupContent, newestSnapshot, referencedFiles, sha256File } from './backupCheck.ts';
import { filesDir, MAX_FILE_BYTES, parseFileName } from './files.ts';
import { VERSION } from './version.ts';

/** From before the rename (ADR 0013): older versions read these files too. */
export const BACKUP_FORMAT = 'lernpilot-sicherung';
export const BACKUP_FORMAT_VERSION = 1;
/** settings that are notes, not this installation: everything else (password, backup status) stays where it is */
export const CONTENT_SETTINGS = ['preferences', 'review_ratings'];

export type Manifest = {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  app: string;
  appVersion: string;
  createdAt: string;
  deployment: string;
  database: { path: string; sha256: string; size: number };
  content: BackupContent;
  /** files the data refers to that were not on the server when the file was written */
  missingFiles: string[];
  /** deliberately not in the file */
  excluded: string[];
};

const stamp = (d: Date) =>
  d
    .toISOString()
    .replace(/:/g, '-')
    .replace(/\.\d+Z$/, 'Z');

/** A folder for temporary work on the same drive as the data (a rename stays a rename, also in Docker). */
export function workDir(home: string, name: string): string {
  const dir = join(home, 'tmp', name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * A copy of the database for the backup file: consistent (VACUUM INTO), without sign-ins, password hash and backup
 * status. secure_delete overwrites what is removed, so it is not left in free pages of the file either.
 */
function portableCopy(db: DatabaseSync, path: string): void {
  db.exec(`VACUUM INTO '${path.replace(/'/g, "''")}'`);
  const copy = new DatabaseSync(path);
  try {
    copy.exec('PRAGMA secure_delete = ON; DELETE FROM sessions;');
    copy
      .prepare(`DELETE FROM settings WHERE key NOT IN (${CONTENT_SETTINGS.map(() => '?').join(', ')})`)
      .run(...CONTENT_SETTINGS);
    copy.exec('VACUUM');
    const ok = (copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
    if (ok !== 'ok') throw new Error('Integritätsprüfung der Sicherungsdatei fehlgeschlagen: ' + ok);
  } finally {
    copy.close();
  }
}

/**
 * Streams the backup file. The database copy is made and checked before the first byte is sent, so a failure
 * there still answers with an error; a failure while files are streamed cuts the download off (never a short file
 * that looks complete: the manifest is the last entry).
 */
export async function writeBackupFile(
  db: DatabaseSync,
  home: string,
  deployment: string,
  start: () => Writable,
): Promise<void> {
  const tmpDir = workDir(home, 'download-' + randomBytes(6).toString('hex'));
  try {
    const createdAt = new Date();
    const dbName = `lernpilot-${stamp(createdAt)}.sqlite`;
    const dbPath = join(tmpDir, dbName);
    portableCopy(db, dbPath);
    const copy = new DatabaseSync(dbPath, { readOnly: true });
    let names: string[];
    let content: BackupContent;
    try {
      names = [...referencedFiles(copy)].sort();
      content = backupContent(copy);
    } finally {
      copy.close();
    }
    const dir = filesDir(home);
    const present = names.filter((n) => existsSync(join(dir, n)));
    const manifest: Manifest = {
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      app: APP_NAME,
      appVersion: VERSION,
      createdAt: createdAt.toISOString(),
      deployment,
      database: { path: `db/${dbName}`, sha256: await sha256File(dbPath), size: statSync(dbPath).size },
      content,
      missingFiles: names.filter((n) => !present.includes(n)),
      excluded: ['Anmeldungen', 'Passwort', 'Sicherungsziele und Sicherungsstatus', 'Darstellung je Gerät'],
    };

    const out = start();
    await new Promise<void>((resolve, reject) => {
      const zip = new Zip((err, chunk, final) => {
        if (err) return reject(err);
        out.write(chunk);
        if (final) out.end(resolve);
      });
      const add = async (name: string, path: string, deflate: boolean) => {
        const entry = deflate ? new ZipDeflate(name, { level: 6 }) : new ZipPassThrough(name);
        zip.add(entry);
        for await (const chunk of createReadStream(path)) {
          if (out.destroyed) throw new Error('Download abgebrochen');
          entry.push(chunk as Buffer);
          // the socket is slower than the disk: wait instead of holding the whole file in memory
          if (out.writableNeedDrain) await drained(out);
        }
        entry.push(new Uint8Array(0), true);
      };
      const text = (name: string, value: string) => {
        const entry = new ZipDeflate(name, { level: 6 });
        zip.add(entry);
        entry.push(strToU8(value), true);
      };
      (async () => {
        text('LIESMICH.txt', readme(manifest));
        await add(manifest.database.path, dbPath, true);
        // images and PDFs are compressed already
        for (const n of present) await add(`files/${n}`, join(dir, n), false);
        text('manifest.json', JSON.stringify(manifest, null, 2));
        zip.end();
      })().catch((e) => {
        zip.terminate();
        out.destroy(e as Error);
        reject(e);
      });
    });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

const readme = (m: Manifest) =>
  [
    `${APP_NAME}-Sicherungsdatei`,
    '',
    `Geschrieben am ${m.createdAt} von ${APP_NAME} ${m.appVersion} (${m.deployment}).`,
    `${m.content.days} Tage, ${m.content.versions} Versionen, ${m.content.files} Bilder und Anhänge.`,
    '',
    `Wiederherstellen: in ${APP_NAME} unter Einstellungen > Daten und Sicherung > „Wiederherstellen …“`,
    'die Datei auswählen. Sie wird vorher vollständig geprüft.',
    '',
    'Die Datei ist nicht verschlüsselt. Sie enthält deine Notizen, aber weder Passwort noch Anmeldungen.',
  ].join('\r\n');

/** Resolves when the download takes more; rejects when it was cancelled, so the temporary copy is removed. */
function drained(out: Writable): Promise<void> {
  return new Promise((resolve, reject) => {
    if (out.destroyed) return reject(new Error('Download abgebrochen'));
    const done = () => {
      out.off('close', gone);
      resolve();
    };
    const gone = () => {
      out.off('drain', done);
      reject(new Error('Download abgebrochen'));
    };
    out.once('drain', done);
    out.once('close', gone);
  });
}

export type ExtractedBackup = { dir: string; dbPath: string; manifest: Manifest | null };

/** the size limits of what an uploaded file may unpack to: a damaged or hostile ZIP must not fill the disk */
const MAX_DB_BYTES = 4 * 1024 ** 3;
const MAX_TOTAL_BYTES = 32 * 1024 ** 3;
const MAX_ENTRIES = 200_000;
// an unpacked backup folder zipped again may carry one folder around everything
const ENTRY =
  /^(?:[^/]+\/)?(manifest\.json|LIESMICH\.txt|db\/lernpilot-[0-9TZ.-]+(?:-vor-[0-9A-Za-z._-]+)?\.sqlite|files\/[^/]+)$/;

/**
 * Unpacks a backup file into `dir` (db/ and files/), streaming: never more than one chunk in memory. Every file is
 * checked against its name (SHA-256) while it is written, the database against the manifest. Entries outside the
 * format are skipped, so a path in the archive can never reach outside `dir`.
 */
export async function extractBackupFile(zipPath: string, dir: string): Promise<ExtractedBackup> {
  mkdirSync(join(dir, 'db'), { recursive: true });
  mkdirSync(join(dir, 'files'), { recursive: true });
  let total = 0;
  let entries = 0;
  let manifestText = '';
  const snapshots: string[] = [];
  const bad: string[] = [];
  /** entries begun and not ended: a download cut off in the middle */
  const open = new Map<string, number>();
  const unzip = new Unzip((file) => {
    if (++entries > MAX_ENTRIES) throw new Error('Die Datei enthält zu viele Einträge.');
    const rel = ENTRY.exec(file.name.replace(/\\/g, '/'))?.[1];
    const fileName = rel ? rel.slice(rel.indexOf('/') + 1) : '';
    const parsed = rel?.startsWith('files/') ? parseFileName(fileName) : null;
    if (!rel || rel === 'LIESMICH.txt' || (rel.startsWith('files/') && !parsed)) {
      // read and dropped: an entry never started stays in fflate's memory. Small extras (a folder entry, a
      // desktop.ini of a re-zipped folder) pass; anything large outside the format stops the check
      let skipped = 0;
      file.ondata = (err, chunk) => {
        if (err) throw err;
        skipped += chunk.length;
        total += chunk.length;
        if (skipped > 1024 * 1024) throw new Error(`Der Eintrag ${file.name} gehört nicht zu einer Sicherung.`);
      };
      file.start();
      return;
    }
    const isDb = rel.startsWith('db/');
    const target = isDb ? join(dir, 'db', fileName) : parsed ? join(dir, 'files', fileName) : null;
    const tmp = target && `${target}.tmp`;
    const fd = tmp ? openSync(tmp, 'w') : -1;
    open.set(rel, fd);
    const hash = createHash('sha256');
    let size = 0;
    file.ondata = (err, chunk, final) => {
      if (err) throw err;
      size += chunk.length;
      total += chunk.length;
      if (total > MAX_TOTAL_BYTES) throw new Error('Die Datei entpackt zu mehr als 32 GB.');
      if (isDb ? size > MAX_DB_BYTES : parsed ? size > MAX_FILE_BYTES : size > 1024 * 1024)
        throw new Error(`Der Eintrag ${rel} ist zu groß.`);
      if (fd >= 0) {
        writeSync(fd, chunk);
        hash.update(chunk);
      } else manifestText += Buffer.from(chunk).toString('utf8');
      if (!final) return;
      open.delete(rel);
      if (fd >= 0) {
        closeSync(fd);
        if (parsed && hash.digest('hex') !== parsed.hash) {
          rmSync(tmp as string);
          bad.push(fileName);
          return;
        }
        renameSync(tmp as string, target as string);
        if (isDb) snapshots.push(fileName);
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  unzip.register(UnzipPassThrough);
  try {
    for await (const chunk of createReadStream(zipPath)) unzip.push(chunk as Buffer);
    unzip.push(new Uint8Array(0), true);
  } finally {
    for (const fd of open.values()) if (fd >= 0) closeSync(fd);
  }
  if (open.size) throw new Error('Die Sicherungsdatei ist unvollständig (abgebrochener Download?).');

  if (bad.length)
    throw new Error(
      `${bad.length} Dateien in der Sicherung sind beschädigt (Prüfsumme stimmt nicht), z. B. ${bad[0]}.`,
    );
  let manifest: Manifest | null = null;
  if (manifestText) {
    try {
      manifest = JSON.parse(manifestText) as Manifest;
    } catch {
      throw new Error('Das Inhaltsverzeichnis der Sicherung (manifest.json) ist beschädigt.');
    }
    if (manifest.format !== BACKUP_FORMAT) throw new Error(`Das ist keine ${APP_NAME}-Sicherungsdatei.`);
    if (manifest.formatVersion > BACKUP_FORMAT_VERSION)
      throw new Error(`Die Sicherungsdatei stammt aus einer neueren ${APP_NAME}-Version. Bitte zuerst aktualisieren.`);
  }
  const chosen = manifest ? manifest.database.path.slice('db/'.length) : newestSnapshot(snapshots);
  if (!chosen || !snapshots.includes(chosen))
    throw new Error(
      manifest
        ? 'Die Datenbank fehlt in der Sicherungsdatei: die Datei ist unvollständig.'
        : `In der Datei ist keine ${APP_NAME}-Sicherung.`,
    );
  const dbPath = join(dir, 'db', chosen);
  if (manifest && (await sha256File(dbPath)) !== manifest.database.sha256)
    throw new Error('Die Datenbank in der Sicherungsdatei ist beschädigt (Prüfsumme stimmt nicht).');
  return { dir, dbPath, manifest };
}
