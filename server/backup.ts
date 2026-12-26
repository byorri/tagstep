import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { APP_NAME } from '../shared/product.ts';
import { externalImages, referencedFiles } from './backupCheck.ts';
import { getSetting, SCHEMA_VERSION, setSetting } from './db.ts';
import { noteError } from './errorLog.ts';
import { filesDir, parseFileName, syncDir, syncFile } from './files.ts';

export type BackupTargetResult = {
  target: string;
  ok: boolean;
  at: string;
  snapshot?: string;
  filesCopied?: number;
  error?: string;
  /** last time this target was written without error, also when this run failed */
  lastOk?: string;
  /** stored files the data refers to that were not on the server (an upload from a device still pending) */
  missingFiles?: number;
  /** pictures kept only as a link to a web page: no backup can hold them */
  externalImages?: number;
};

const stamp = (d = new Date()) =>
  d
    .toISOString()
    .replace(/[:]/g, '-')
    .replace(/\.\d+Z$/, 'Z');

export function localBackupDir(home: string): string {
  return join(home, 'backups');
}

/** Fingerprint of the data; a backup is skipped when nothing changed since the last successful one. */
export function dataFingerprint(db: DatabaseSync): string {
  const d = db
    .prepare("SELECT count(*) AS n, coalesce(max(updated_at), '') AS u, coalesce(sum(revision), 0) AS r FROM days")
    .get() as { n: number; u: string; r: number };
  const f = db.prepare('SELECT count(*) AS n FROM files').get() as { n: number };
  const v = db.prepare('SELECT coalesce(max(id), 0) AS m FROM revisions').get() as { m: number };
  // ratings from the review mode and the shared preferences live in settings and are part of the backup too
  const ratings = createHash('sha256')
    .update(getSetting(db, 'review_ratings') ?? '')
    .update('|')
    .update(getSetting(db, 'preferences') ?? '')
    .digest('hex')
    .slice(0, 16);
  return `${d.n}|${d.u}|${d.r}|${f.n}|${v.m}|${ratings}`;
}

/**
 * Writes one backup into `target`:
 *   db/lernpilot-<time>.sqlite   consistent snapshot (VACUUM INTO), checked with integrity_check
 *   files/<sha256>.<ext>         images and attachments; content-addressed and never changed, so copied once
 *   LIESMICH.txt                 how to restore
 * With `label` (the safety copy before a restore) the name carries milliseconds and the label, so it is never
 * pruned and never replaces another copy.
 */
export function backupTo(
  db: DatabaseSync,
  home: string,
  target: string,
  { label }: { label?: string } = {},
): BackupTargetResult {
  const at = new Date().toISOString();
  try {
    mkdirSync(join(target, 'db'), { recursive: true });
    mkdirSync(join(target, 'files'), { recursive: true });
    let name = `lernpilot-${stamp()}.sqlite`;
    if (label) {
      const labelled = (t: number) => `lernpilot-${new Date(t).toISOString().replace(/:/g, '-')}-${label}.sqlite`;
      let t = Date.now();
      while (existsSync(join(target, 'db', labelled(t)))) t++;
      name = labelled(t);
    }
    const tmp = join(target, 'db', name + '.tmp');
    if (existsSync(tmp)) rmSync(tmp);
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const check = new DatabaseSync(tmp, { readOnly: true });
    try {
      const ok = (check.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
      if (ok !== 'ok') throw new Error('Integritätsprüfung der Sicherung fehlgeschlagen: ' + ok);
    } finally {
      check.close();
    }
    // VACUUM INTO does not flush its output; the safety copy before a restore must survive a power loss
    syncFile(tmp);

    let filesCopied = 0;
    const src = filesDir(home);
    for (const f of readdirSync(src)) {
      if (f.endsWith('.tmp')) continue;
      const dst = join(target, 'files', f);
      const size = statSync(join(src, f)).size;
      if (existsSync(dst) && statSync(dst).size === size) continue;
      copyFileSync(join(src, f), dst + '.tmp');
      syncFile(dst + '.tmp');
      renameSync(dst + '.tmp', dst);
      filesCopied++;
    }
    if (filesCopied) syncDir(join(target, 'files'));
    const missingFiles = [...referencedFiles(db)].filter((f) => !existsSync(join(target, 'files', f))).length;
    // publish the snapshot only after every file it refers to is in place
    renameSync(tmp, join(target, 'db', name));
    syncDir(join(target, 'db'));
    writeFileSync(join(target, 'LIESMICH.txt'), readme(at));
    prune(join(target, 'db'));
    return { target, ok: true, at, snapshot: name, filesCopied, missingFiles, externalImages: externalImages(db) };
  } catch (e) {
    noteError(home, 'Sicherung', e);
    return { target, ok: false, at, error: (e as Error).message };
  }
}

const readme = (at: string) =>
  [
    'LernPilot-Sicherung', // fixed: marks the folder as a backup (backupTargets.ts), stays after a rename
    '',
    'db\\      Datenbank-Stände (neueste = jüngster Zeitstempel)',
    'files\\   alle Bilder und Anhänge',
    '',
    `Wiederherstellen in der installierten App: ${APP_NAME}-Symbol im Infobereich, „Sicherung wiederherstellen …“.`,
    '',
    `Wiederherstellen in einer Entwicklungskopie (${APP_NAME} vorher beenden):`,
    '  npm run restore -- "<dieser Ordner>"',
    'oder mit einem bestimmten Stand:',
    '  npm run restore -- "<dieser Ordner>" lernpilot-2026-12-14T07-00-00Z.sqlite',
    '',
    `Schema-Version ${SCHEMA_VERSION}, zuletzt geschrieben ${at}`,
  ].join('\r\n');

async function sha256(path: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return h.digest('hex');
}

/**
 * Copies a finished, checked local backup to another folder (USB disk, NAS share). Asynchronous, so a slow
 * share never stops the server; SQLite itself never writes over the network. Every copied file is read back
 * and compared with its SHA-256 name, the database with the local snapshot, before the snapshot is published.
 * `verifyExisting` also re-reads files already in the target (manual runs), not only the new ones.
 */
export async function copyBackupTo(
  home: string,
  snapshot: string,
  target: string,
  { verifyExisting = false }: { verifyExisting?: boolean } = {},
): Promise<BackupTargetResult> {
  try {
    await mkdir(join(target, 'db'), { recursive: true });
    await mkdir(join(target, 'files'), { recursive: true });
    let filesCopied = 0;
    const src = filesDir(home);
    for (const f of await readdir(src)) {
      const parsed = parseFileName(f);
      if (!parsed) continue; // .tmp and anything that is not a stored file
      const dst = join(target, 'files', f);
      const size = (await stat(join(src, f))).size;
      if (
        (await stat(dst).catch(() => null))?.size === size &&
        (!verifyExisting || (await sha256(dst)) === parsed.hash)
      )
        continue;
      await copyFile(join(src, f), dst + '.tmp');
      if ((await sha256(dst + '.tmp')) !== parsed.hash) {
        await rm(dst + '.tmp', { force: true });
        throw new Error(`Die Kopie von ${f} stimmt nicht mit ihrer Prüfsumme überein`);
      }
      await rename(dst + '.tmp', dst);
      filesCopied++;
    }
    const name = basename(snapshot);
    const tmp = join(target, 'db', name + '.tmp');
    await copyFile(snapshot, tmp);
    if ((await sha256(tmp)) !== (await sha256(snapshot))) {
      await rm(tmp, { force: true });
      throw new Error('Die Kopie der Datenbank stimmt nicht mit dem Original überein');
    }
    // publish the snapshot only after every file it refers to is in place and checked
    await rename(tmp, join(target, 'db', name));
    const at = new Date().toISOString();
    await writeFile(join(target, 'LIESMICH.txt'), readme(at));
    await pruneAsync(join(target, 'db'));
    return { target, ok: true, at, snapshot: name, filesCopied };
  } catch (e) {
    noteError(home, 'Sicherung', e);
    return { target, ok: false, at: new Date().toISOString(), error: (e as Error).message };
  }
}

/** Keep: everything from the last 48 h, newest per day for 30 days, per ISO-ish week for 26 weeks, per month forever. */
export function snapshotsToRemove(names: string[], now = Date.now()): string[] {
  const snaps = names
    .filter((f) => /^lernpilot-.*\.sqlite$/.test(f))
    .sort()
    .reverse();
  const keep = new Set<string>();
  const seen = new Set<string>();
  for (const f of snaps) {
    const iso = f.slice('lernpilot-'.length, -'.sqlite'.length).replace(/T(\d\d)-(\d\d)-(\d\d)Z/, 'T$1:$2:$3Z');
    const t = Date.parse(iso);
    if (Number.isNaN(t)) {
      keep.add(f);
      continue;
    }
    const age = now - t;
    const day = iso.slice(0, 10);
    const week = 'w' + Math.floor(t / (7 * 86_400_000));
    const month = 'm' + iso.slice(0, 7);
    if (age < 48 * 3_600_000) keep.add(f);
    else if (age < 30 * 86_400_000 && !seen.has(day)) keep.add(f);
    else if (age < 182 * 86_400_000 && !seen.has(week)) keep.add(f);
    else if (!seen.has(month)) keep.add(f);
    seen.add(day);
    seen.add(week);
    seen.add(month);
  }
  return snaps.filter((f) => !keep.has(f));
}

export function prune(dbDir: string, now = Date.now()): string[] {
  const removed = snapshotsToRemove(readdirSync(dbDir), now);
  for (const f of removed) rmSync(join(dbDir, f));
  return removed;
}

async function pruneAsync(dbDir: string): Promise<void> {
  for (const f of snapshotsToRemove(await readdir(dbDir))) await rm(join(dbDir, f), { force: true });
}

/** extra targets with a copy still running; such a target is skipped, never copied to twice at once */
const copying = new Map<string, Promise<BackupTargetResult>>();

export type BackupOptions = {
  force?: boolean;
  retryDelayMs?: number;
  /** how long a run waits for one target; the copy itself goes on and records its own result when it ends */
  copyTimeoutMs?: number;
};

/**
 * The local backup first: a consistent, checked snapshot on this disk, taken in every run, whatever an extra
 * target is doing. Then a copy of it to each extra target, a failed copy tried once more after a pause.
 */
export async function runBackups(
  db: DatabaseSync,
  home: string,
  extraTargets: string[],
  { force = false, retryDelayMs = 15_000, copyTimeoutMs = 5 * 60_000 }: BackupOptions = {},
): Promise<BackupTargetResult[] | null> {
  const fp = dataFingerprint(db) + '|' + extraTargets.join(';');
  setSetting(db, 'backup_checked_at', new Date().toISOString());
  if (!force && getSetting(db, 'backup_fingerprint') === fp) return null;
  const order = [localBackupDir(home), ...extraTargets];
  const local = backupTo(db, home, localBackupDir(home));
  record(db, order, [local]);
  const results = await Promise.all(
    extraTargets.map(async (target): Promise<BackupTargetResult> => {
      if (!local.ok || !local.snapshot)
        return { target, ok: false, at: local.at, error: 'Die lokale Sicherung ist fehlgeschlagen' };
      if (copying.has(target))
        return { target, ok: false, at: local.at, error: 'Die vorige Kopie in dieses Ziel läuft noch' };
      const snapshot = join(localBackupDir(home), 'db', local.snapshot);
      const job = (async () => {
        let r = await copyBackupTo(home, snapshot, target, { verifyExisting: force });
        if (!r.ok) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
          r = await copyBackupTo(home, snapshot, target, { verifyExisting: force });
        }
        return r;
      })();
      copying.set(target, job);
      void job.then(
        (r) => {
          copying.delete(target);
          try {
            record(db, order, [r]); // also when the run stopped waiting for it
          } catch {
            // the database was closed at shutdown; the copy itself is complete or was not published
          }
        },
        () => copying.delete(target),
      );
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<BackupTargetResult>((resolve) => {
        timer = setTimeout(
          () =>
            resolve({
              target,
              ok: false,
              at: new Date().toISOString(),
              error: 'Das Ziel antwortet zu langsam; die Kopie läuft im Hintergrund weiter',
            }),
          copyTimeoutMs,
        );
      });
      return Promise.race([job, timeout]).finally(() => clearTimeout(timer));
    }),
  );
  const all = [local, ...results];
  record(db, order, results);
  if (all.every((r) => r.ok)) setSetting(db, 'backup_fingerprint', fp);
  return all;
}

/** Merges results into the stored status per target; an older result never replaces a newer one. */
function record(db: DatabaseSync, order: string[], results: BackupTargetResult[]): void {
  const lastOk: Record<string, string> = JSON.parse(getSetting(db, 'backup_last_ok') ?? '{}');
  const byTarget = new Map(backupStatus(db).map((r) => [r.target, r]));
  for (const r of results) {
    if (r.ok && !(lastOk[r.target] > r.at)) lastOk[r.target] = r.at;
    const old = byTarget.get(r.target);
    if (!old || old.at <= r.at) byTarget.set(r.target, r);
  }
  setSetting(db, 'backup_last_ok', JSON.stringify(lastOk));
  const status = order.flatMap((t) => {
    const r = byTarget.get(t);
    return r ? [{ ...r, lastOk: lastOk[t] }] : [];
  });
  setSetting(db, 'backup_status', JSON.stringify(status));
}

export function backupStatus(db: DatabaseSync): BackupTargetResult[] {
  const raw = getSetting(db, 'backup_status');
  return raw ? (JSON.parse(raw) as BackupTargetResult[]) : [];
}
