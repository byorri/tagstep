// Is a backup complete, and can this program restore it? One measure for every source: the hourly backup, the copy
// before an update or a restore, a backup on another drive and the downloaded backup file (ADR 0010).
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { APP_NAME } from '../shared/product.ts';
import { MIGRATIONS } from './db.ts';
import { parseFileName } from './files.ts';

const FILE_REF = /\/files\/([a-f0-9]{64}\.[a-z]+)/g;

/** What a backup holds, in the words the restore dialog shows. */
export type BackupContent = {
  schema: number;
  /** days with content */
  days: number;
  firstDay: string | null;
  lastDay: string | null;
  /** newest change to a day: what was written later is not in this backup */
  lastChange: string | null;
  versions: number;
  files: number;
  questions: number;
  keySentences: number;
  tags: number;
  ratings: number;
};

export type BackupCheck = {
  /** reasons this backup cannot be restored at all; empty when it can */
  problems: string[];
  /** stored files it refers to that are in none of the folders searched */
  missingFiles: string[];
  /** pictures kept only as a link to a web page: never in a backup */
  externalImages: number;
  content: BackupContent | null;
};

/** Every stored file a database refers to: its file list and each link in a day or one of its versions. */
export function referencedFiles(db: DatabaseSync): Set<string> {
  const names = new Set<string>();
  for (const r of db.prepare('SELECT name FROM files').all() as { name: string }[])
    if (parseFileName(r.name)) names.add(r.name);
  for (const table of ['days', 'revisions'])
    for (const r of db.prepare(`SELECT doc FROM ${table} WHERE doc LIKE '%/files/%'`).iterate() as Iterable<{
      doc: string;
    }>)
      for (const m of r.doc.matchAll(FILE_REF)) if (parseFileName(m[1])) names.add(m[1]);
  return names;
}

/** Image blocks whose picture is a web address: the backup can only keep the link. */
export function externalImages(db: DatabaseSync): number {
  return (
    db.prepare("SELECT count(*) AS n FROM blocks WHERE kind = 'bild' AND image LIKE 'http%'").get() as { n: number }
  ).n;
}

export function backupContent(db: DatabaseSync): BackupContent {
  const one = <T>(sql: string) => db.prepare(sql).get() as T;
  const days = one<{ n: number; first: string | null; last: string | null; changed: string | null }>(
    "SELECT count(*) AS n, min(date) AS first, max(date) AS last, max(updated_at) AS changed FROM days WHERE doc != '[]'",
  );
  const kinds = one<{ q: number; k: number }>(
    "SELECT count(*) FILTER (WHERE kind = 'frage') AS q, count(*) FILTER (WHERE kind = 'merksatz') AS k FROM blocks",
  );
  const ratings = (
    db.prepare("SELECT value FROM settings WHERE key = 'review_ratings'").get() as { value: string } | undefined
  )?.value;
  return {
    schema: one<{ user_version: number }>('PRAGMA user_version').user_version,
    days: days.n,
    firstDay: days.first,
    lastDay: days.last,
    lastChange: days.changed,
    versions: one<{ n: number }>('SELECT count(*) AS n FROM revisions').n,
    files: one<{ n: number }>('SELECT count(*) AS n FROM files').n,
    questions: kinds.q,
    keySentences: kinds.k,
    tags: one<{ n: number }>('SELECT count(DISTINCT value) AS n FROM day_summary, json_each(day_summary.tags)').n,
    ratings: ratings ? Object.keys(JSON.parse(ratings)).length : 0,
  };
}

export async function sha256File(path: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return h.digest('hex');
}

/** The first folder that holds `name` with the bytes its name promises (content-addressed: name = SHA-256). */
export async function findFile(name: string, dirs: string[], verify: boolean): Promise<string | null> {
  const hash = parseFileName(name)?.hash;
  for (const dir of dirs) {
    const path = join(dir, name);
    if (!existsSync(path) || statSync(path).size === 0) continue;
    if (!verify || (await sha256File(path)) === hash) return path;
  }
  return null;
}

const REQUIRED_TABLES = ['days', 'revisions', 'files', 'settings', 'blocks', 'day_summary'];

/**
 * Checks a database snapshot and the files it needs. `fileDirs` are searched in order; with `verify` every file is
 * read and compared with its checksum (the check before a restore), without only its presence counts (lists).
 */
export async function checkBackup(
  dbPath: string,
  fileDirs: string[],
  { verify = true }: { verify?: boolean } = {},
): Promise<BackupCheck> {
  const result: BackupCheck = { problems: [], missingFiles: [], externalImages: 0, content: null };
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
  } catch (e) {
    result.problems.push(`Die Datenbank lässt sich nicht öffnen: ${(e as Error).message}`);
    return result;
  }
  let names: Set<string>;
  try {
    const integrity = verify ? 'integrity_check' : 'quick_check';
    const ok = (db.prepare(`PRAGMA ${integrity}`).get() as Record<string, string>)[integrity];
    if (ok !== 'ok') {
      result.problems.push(`Die Datenbank ist beschädigt (${ok}).`);
      return result;
    }
    const schema = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    const tables = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
        (t) => t.name,
      ),
    );
    if (schema === 0 || REQUIRED_TABLES.some((t) => !tables.has(t))) {
      result.problems.push(`Das ist keine ${APP_NAME}-Datenbank.`);
      return result;
    }
    if (schema > MIGRATIONS.length) {
      result.problems.push(
        `Die Sicherung stammt aus einer neueren ${APP_NAME}-Version (Schema ${schema}, dieses Programm kennt ${MIGRATIONS.length}). Bitte zuerst ${APP_NAME} aktualisieren.`,
      );
      return result;
    }
    result.content = backupContent(db);
    result.externalImages = externalImages(db);
    names = referencedFiles(db);
  } catch (e) {
    result.problems.push(`Die Datenbank lässt sich nicht lesen: ${(e as Error).message}`);
    return result;
  } finally {
    db.close();
  }
  for (const name of [...names].sort()) if (!(await findFile(name, fileDirs, verify))) result.missingFiles.push(name);
  return result;
}

/** The newest snapshot by the time in its name: update snapshots carry milliseconds, ordinary backups do not. */
export function newestSnapshot(names: string[]): string | undefined {
  const time = (f: string) => {
    const m = /^lernpilot-(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)(\.\d{3})?Z/.exec(f);
    return m ? Date.parse(`${m[1]}:${m[2]}:${m[3]}${m[4] ?? ''}Z`) : Number.NEGATIVE_INFINITY;
  };
  return [...names].sort((a, b) => time(a) - time(b) || a.localeCompare(b)).at(-1);
}

export type SnapshotKind = 'automatisch' | 'vor-update' | 'vor-wiederherstellung';

export type SnapshotInfo = {
  name: string;
  kind: SnapshotKind;
  /** the version an update went to, for "vor-update" */
  version?: string;
  at: string | null;
  size: number;
};

const SNAPSHOT = /^lernpilot-(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)(\.\d{3})?Z(?:-vor-(.+))?\.sqlite$/;

export function snapshotInfo(dir: string, name: string): SnapshotInfo | null {
  const m = SNAPSHOT.exec(name);
  if (!m) return null;
  const t = Date.parse(`${m[1]}:${m[2]}:${m[3]}${m[4] ?? ''}Z`);
  const kind: SnapshotKind = !m[5]
    ? 'automatisch'
    : m[5] === 'wiederherstellung'
      ? 'vor-wiederherstellung'
      : 'vor-update';
  return {
    name,
    kind,
    ...(kind === 'vor-update' ? { version: m[5] } : {}),
    at: Number.isNaN(t) ? null : new Date(t).toISOString(),
    size: statSync(join(dir, name)).size,
  };
}

/** Snapshots in a backup folder's db/, newest first. */
export function listSnapshots(backupDir: string): SnapshotInfo[] {
  const dir = join(backupDir, 'db');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .flatMap((f) => snapshotInfo(dir, f) ?? [])
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '') || b.name.localeCompare(a.name));
}
