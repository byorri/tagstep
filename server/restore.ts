import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { APP_NAME } from '../shared/product.ts';
import { backupTo, localBackupDir } from './backup.ts';
import {
  type BackupCheck,
  checkBackup,
  findFile,
  newestSnapshot,
  referencedFiles,
  type SnapshotKind,
  sha256File,
} from './backupCheck.ts';
import { CONTENT_SETTINGS, extractBackupFile, workDir } from './backupFile.ts';
import { getSetting, migrate, reindexDay, setSetting, tx } from './db.ts';
import { filesDir, parseFileName, syncDir, syncFile } from './files.ts';
import { acquireLock, releaseLock, runningServer } from './instance.ts';

export { newestSnapshot };

export type RestoreReport = {
  snapshot: string;
  safetyCopy: string | null;
  days: number;
  filesRestored: number;
  filesMissing: string[];
};

/**
 * Restores a backup folder (as written by backupTo, or an unpacked backup file) into `home`, with Tagstep stopped:
 * the way from the tray icon and the command line. The current database is kept as a safety copy first; images are
 * copied back if missing. Password and sign-ins stay those of the current database when it can be read (as in the
 * restore inside the app); a backup file holds neither.
 */
export async function restoreBackup(home: string, backupDir: string, snapshotName?: string): Promise<RestoreReport> {
  if (runningServer(home)) throw new Error(`${APP_NAME} läuft noch. Bitte zuerst beenden.`);
  mkdirSync(home, { recursive: true });
  // held until the end: a server starting meanwhile must not open the database while it is replaced
  if (await acquireLock(home)) throw new Error(`${APP_NAME} läuft noch. Bitte zuerst beenden.`);
  try {
    return restoreLocked(home, backupDir, snapshotName);
  } finally {
    releaseLock(home);
  }
}

/** The same with a backup file (.zip): unpacked and checked into the data folder first, removed afterwards. */
export async function restoreBackupFile(home: string, zipPath: string): Promise<RestoreReport> {
  if (runningServer(home)) throw new Error(`${APP_NAME} läuft noch. Bitte zuerst beenden.`);
  const dir = workDir(home, `datei-${randomBytes(6).toString('hex')}`);
  try {
    const { dbPath } = await extractBackupFile(zipPath, dir);
    return await restoreBackup(home, dir, basename(dbPath));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function restoreLocked(home: string, backupDir: string, snapshotName?: string): RestoreReport {
  const dbDir = join(backupDir, 'db');
  const snaps = readdirSync(dbDir)
    .filter((f) => /^lernpilot-.*\.sqlite$/.test(f))
    .sort();
  const snapshot = snapshotName ?? newestSnapshot(snaps);
  if (!snapshot || !snaps.includes(snapshot)) throw new Error('Kein passender Sicherungsstand gefunden in ' + dbDir);

  const src = join(dbDir, snapshot);
  const check = new DatabaseSync(src, { readOnly: true });
  let days = 0;
  let fileNames: string[] = [];
  try {
    const ok = (check.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
    if (ok !== 'ok') throw new Error('Sicherungsstand ist beschädigt: ' + ok);
    days = (check.prepare('SELECT count(*) AS n FROM days').get() as { n: number }).n;
    // every file a day or a version links to, as the backup file carries them, not only the file list
    fileNames = [...referencedFiles(check)];
  } finally {
    check.close();
  }

  mkdirSync(home, { recursive: true });
  const target = join(home, 'lernpilot.db');
  let safetyCopy: string | null = null;
  // the highest revision the replaced database ever handed out; open devices may still hold it
  let liveMax = 0;
  let liveReadable = false;
  if (existsSync(target)) {
    try {
      const live = new DatabaseSync(target, { readOnly: true });
      try {
        liveMax = (live.prepare('SELECT coalesce(max(revision), 0) AS m FROM days').get() as { m: number }).m;
        liveReadable = true;
      } finally {
        live.close();
      }
    } catch {
      // a damaged database is the usual reason to restore: never let it block that (the clock below still lifts)
    }
    safetyCopy = join(home, `vor-wiederherstellung-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    copyFileSync(target, safetyCopy);
    syncFile(safetyCopy);
    for (const suffix of ['-wal', '-shm'])
      if (existsSync(target + suffix)) {
        copyFileSync(target + suffix, safetyCopy + suffix);
        syncFile(safetyCopy + suffix);
      }
  }
  copyFileSync(src, target + '.restore.tmp');
  // Devices that stayed open still know revisions up to liveMax. Lifting every day above it makes their
  // next save a conflict copy instead of an overwrite, also when the same backup is restored twice.
  // The clock in ms covers an unreadable database: no earlier restore plus its saves can have reached it,
  // since there is no more than one save per millisecond. Residual risk: a clock set back by more than the
  // time since the last restore, and only if the old database is unreadable too.
  const lift = Math.max(liveMax + 1_000_000, Date.now());
  const tmpDb = new DatabaseSync(target + '.restore.tmp');
  try {
    tmpDb.prepare('UPDATE days SET revision = revision + ?').run(lift);
    if (liveReadable) keepAccess(tmpDb, target);
  } finally {
    tmpDb.close();
  }
  // the files first, the database last: after a power loss in between, the old database is still in place
  let filesRestored = 0;
  const filesMissing: string[] = [];
  const dst = filesDir(home);
  for (const name of fileNames) {
    const from = join(backupDir, 'files', name);
    const to = join(dst, name);
    if (existsSync(to) && existsSync(from) && statSync(to).size === statSync(from).size) continue;
    if (!existsSync(from)) {
      if (!existsSync(to)) filesMissing.push(name);
      continue;
    }
    const tmp = `${to}.${randomBytes(6).toString('hex')}.tmp`;
    copyFileSync(from, tmp);
    syncFile(tmp);
    renameSync(tmp, to);
    filesRestored++;
  }
  if (filesRestored) syncDir(dst);
  syncFile(target + '.restore.tmp');
  for (const suffix of ['-wal', '-shm']) rmSync(target + suffix, { force: true });
  renameSync(target + '.restore.tmp', target);
  syncDir(home);
  return { snapshot, safetyCopy, days, filesRestored, filesMissing };
}

/** Puts the password and the sign-ins of the database at `livePath` into `db`: a restore changes notes, not access. */
function keepAccess(db: DatabaseSync, livePath: string): void {
  db.exec(`ATTACH DATABASE '${livePath.replace(/'/g, "''")}' AS live`);
  try {
    db.exec(`BEGIN;
      DELETE FROM main.settings WHERE key = 'password';
      INSERT INTO main.settings SELECT key, value FROM live.settings WHERE key = 'password';
      DELETE FROM main.sessions;
      INSERT INTO main.sessions SELECT * FROM live.sessions;
      COMMIT;`);
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    db.exec('DETACH DATABASE live');
  }
}

// ---------- restore inside the running app (ADR 0010) ----------

export const LAST_RESTORE = 'last_restore';

/** Where a restore came from; the page writes it out in the viewer's time zone (a Docker server runs in UTC). */
export type RestoreSource = {
  kind: SnapshotKind | 'datei' | 'rueckgaengig';
  /** when the backup was written; for "rueckgaengig" when the restore that is undone happened */
  at: string | null;
  /** for "vor-update": the version updated to; for "datei": the version that wrote it */
  version?: string;
  deployment?: string;
  /** a backup on another drive */
  target?: string;
};

export type RestoreRecord = {
  at: string;
  source: RestoreSource;
  /** snapshot in backups/db with the state before; "Rückgängig machen" restores it */
  safetyCopy: string;
  days: number;
  versions: number;
  files: number;
  filesCopied: number;
  missingFiles: number;
};

export type PreparedRestore = {
  /** copy of the snapshot, migrated to this program's schema; the restore reads only this */
  workDb: string;
  fileDirs: string[];
  source: RestoreSource;
  check: BackupCheck;
};

/**
 * Checks a snapshot and makes the copy a restore works from: migrated to the schema of this program and checked
 * again. The snapshot itself is never written to.
 */
export async function prepareRestore(
  snapshot: string,
  fileDirs: string[],
  source: RestoreSource,
  workDb: string,
): Promise<PreparedRestore> {
  const check = await checkBackup(snapshot, fileDirs);
  const prepared = { workDb, fileDirs, source, check };
  if (check.problems.length) return prepared;
  copyFileSync(snapshot, workDb);
  const work = new DatabaseSync(workDb);
  try {
    migrate(work);
    const ok = (work.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
    if (ok !== 'ok') throw new Error(ok);
  } catch (e) {
    check.problems.push(`Die Sicherung lässt sich nicht auf diese Version bringen: ${(e as Error).message}`);
  } finally {
    work.close();
  }
  return prepared;
}

export function lastRestore(db: DatabaseSync): RestoreRecord | null {
  const raw = getSetting(db, LAST_RESTORE);
  return raw ? (JSON.parse(raw) as RestoreRecord) : null;
}

const RESTORED_TABLES = ['days', 'revisions', 'files'] as const;

/**
 * Replaces the notes of the running installation with a prepared backup. Order:
 *   1. missing or damaged files into files/, each checked against its checksum and flushed (never removed)
 *   2. a checked safety copy of the current state (backups/db/…-vor-wiederherstellung.sqlite, never pruned)
 *   3. one transaction: days, versions, file list and shared settings replaced, search index rebuilt, revisions
 *      lifted above anything an open device may still hold, counts compared, the record for "undo" written
 * Steps 2 and 3 run without a pause in between, so no save can land after the safety copy and be replaced. A crash
 * before the commit leaves everything as it was; the request may be cut off at any point, the server finishes.
 * Password, sign-ins, backup targets and backup status stay.
 */
export async function applyRestore(
  db: DatabaseSync,
  home: string,
  prepared: PreparedRestore,
  { allowIncomplete = false }: { allowIncomplete?: boolean } = {},
): Promise<RestoreRecord> {
  if (prepared.check.problems.length) throw new Error(prepared.check.problems[0]);
  const work = new DatabaseSync(prepared.workDb, { readOnly: true });
  let names: string[];
  try {
    names = [...referencedFiles(work)];
  } finally {
    work.close();
  }
  const dst = filesDir(home);
  let filesCopied = 0;
  const missing: string[] = [];
  for (const name of names) {
    const to = join(dst, name);
    const hash = parseFileName(name)?.hash;
    // a copy here counts only when it is intact; a damaged one is replaced from the backup (same name, same bytes)
    if (existsSync(to) && statSync(to).size > 0 && (await sha256File(to)) === hash) continue;
    const from = await findFile(name, prepared.fileDirs, true);
    if (!from) {
      missing.push(name);
      continue;
    }
    const tmp = join(dst, `${name}.${randomBytes(6).toString('hex')}.tmp`);
    copyFileSync(from, tmp);
    if ((await sha256File(tmp)) !== hash) {
      rmSync(tmp, { force: true });
      throw new Error(`Die Kopie von ${name} stimmt nicht mit ihrer Prüfsumme überein. Nichts wurde geändert.`);
    }
    // on the disk before the database refers to it: a power loss after the commit must not lose the picture
    syncFile(tmp);
    renameSync(tmp, to);
    filesCopied++;
  }
  if (filesCopied) syncDir(dst);
  if (missing.length && !allowIncomplete)
    throw new Error(`${missing.length} Bilder oder Anhänge fehlen in der Sicherung. Nichts wurde geändert.`);

  // from here on synchronous: nothing else runs on the server until the commit
  const safety = backupTo(db, home, localBackupDir(home), { label: 'vor-wiederherstellung' });
  if (!safety.ok || !safety.snapshot)
    throw new Error(`Die Sicherheitskopie ließ sich nicht anlegen: ${safety.error}. Nichts wurde geändert.`);
  const record: RestoreRecord = {
    at: new Date().toISOString(),
    source: prepared.source,
    safetyCopy: safety.snapshot,
    days: 0,
    versions: 0,
    files: 0,
    filesCopied,
    missingFiles: missing.length,
  };
  db.exec(`ATTACH DATABASE '${prepared.workDb.replace(/'/g, "''")}' AS src`);
  try {
    tx(db, () => {
      const liveMax = (db.prepare('SELECT coalesce(max(revision), 0) AS m FROM main.days').get() as { m: number }).m;
      // as in restoreBackup: open devices still know revisions up to liveMax, their next save becomes a conflict copy
      const lift = Math.max(liveMax + 1_000_000, Date.now());
      db.exec(
        'DELETE FROM main.days; DELETE FROM main.revisions; DELETE FROM main.files; DELETE FROM main.blocks; DELETE FROM main.blocks_fts; DELETE FROM main.tag_sections; DELETE FROM main.day_summary;',
      );
      db.prepare(
        'INSERT INTO main.days (date, revision, doc, meta, created_at, updated_at) SELECT date, revision + ?, doc, meta, created_at, updated_at FROM src.days',
      ).run(lift);
      db.exec(
        'INSERT INTO main.revisions (id, date, revision, doc, meta, kind, created_at) SELECT id, date, revision, doc, meta, kind, created_at FROM src.revisions',
      );
      db.exec(
        'INSERT INTO main.files (name, size, mime, created_at) SELECT name, size, mime, created_at FROM src.files',
      );
      for (const key of CONTENT_SETTINGS) {
        db.prepare('DELETE FROM main.settings WHERE key = ?').run(key);
        db.prepare('INSERT INTO main.settings (key, value) SELECT key, value FROM src.settings WHERE key = ?').run(key);
      }
      for (const d of db.prepare('SELECT date, doc FROM main.days').all() as { date: string; doc: string }[])
        reindexDay(db, d.date, JSON.parse(d.doc));
      for (const table of RESTORED_TABLES) {
        const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
        const here = count(`SELECT count(*) AS n FROM main.${table}`);
        if (here !== count(`SELECT count(*) AS n FROM src.${table}`))
          throw new Error(`Nach dem Einspielen stimmt die Anzahl in ${table} nicht. Nichts wurde geändert.`);
      }
      const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
      record.days = n("SELECT count(*) AS n FROM main.days WHERE doc != '[]'");
      record.versions = n('SELECT count(*) AS n FROM main.revisions');
      record.files = n('SELECT count(*) AS n FROM main.files');
      setSetting(db, LAST_RESTORE, JSON.stringify(record));
      // the next hourly backup runs even if the fingerprint happens to match an earlier state
      db.prepare("DELETE FROM main.settings WHERE key = 'backup_fingerprint'").run();
    });
  } finally {
    db.exec('DETACH DATABASE src');
  }
  return record;
}

/** "Rückgängig machen": restores the safety copy of the last restore, again with a safety copy first. */
export async function undoLastRestore(db: DatabaseSync, home: string, workDb: string): Promise<RestoreRecord> {
  const last = lastRestore(db);
  if (!last) throw new Error('Es gibt keine Wiederherstellung, die sich rückgängig machen lässt.');
  const backups = localBackupDir(home);
  const snapshot = join(backups, 'db', last.safetyCopy);
  if (!existsSync(snapshot))
    throw new Error(`Die Sicherheitskopie ${last.safetyCopy} fehlt in ${join(backups, 'db')}.`);
  const prepared = await prepareRestore(
    snapshot,
    [join(backups, 'files'), filesDir(home)],
    { kind: 'rueckgaengig', at: last.at },
    workDb,
  );
  // the state before may have lacked files already (a picture a device had not sent yet); undo brings back exactly
  // that state, and files are never deleted, so nothing that was there then is missing now
  return applyRestore(db, home, prepared, { allowIncomplete: true });
}
