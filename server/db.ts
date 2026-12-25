import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { IsoDate } from '../shared/calendar.ts';
import { type Block, documentTitles, indexDocument, isMarkerKind } from '../shared/document.ts';

export type DayMeta = {
  status?: 'unterricht' | 'feiertag' | 'urlaub' | 'krank' | 'frei';
  modul?: string;
  start?: string; // HH:MM
  end?: string;
  pauseMin?: number;
  note?: string;
};

export type Day = { date: IsoDate; revision: number; doc: Block[]; meta: DayMeta; updatedAt: string };

// Each entry migrates the schema from index to index+1; never edit a released step, append a new one.
// A step is SQL, or a function for steps that rebuild derived data (the index) from the stored days.
export const MIGRATIONS: (string | ((db: DatabaseSync) => void))[] = [
  `
  CREATE TABLE days (
    date TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    doc TEXT NOT NULL,
    meta TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    revision INTEGER NOT NULL,
    doc TEXT NOT NULL,
    meta TEXT NOT NULL,
    kind TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX revisions_date ON revisions(date, created_at);
  CREATE TABLE blocks (
    date TEXT NOT NULL,
    id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    kind TEXT NOT NULL,
    status TEXT,
    heading TEXT NOT NULL,
    text TEXT NOT NULL,
    tags TEXT NOT NULL,
    image TEXT,
    PRIMARY KEY (date, id)
  );
  CREATE INDEX blocks_kind ON blocks(kind, status);
  CREATE VIRTUAL TABLE blocks_fts USING fts5(text, heading, tags, date UNINDEXED, id UNINDEXED, tokenize = 'trigram remove_diacritics 1');
  CREATE TABLE tag_sections (
    date TEXT NOT NULL,
    tag TEXT NOT NULL,
    anchor TEXT NOT NULL,
    heading TEXT NOT NULL,
    excerpt TEXT NOT NULL,
    images TEXT NOT NULL,
    ord INTEGER NOT NULL
  );
  CREATE INDEX tag_sections_tag ON tag_sections(tag, date);
  CREATE INDEX tag_sections_date ON tag_sections(date);
  CREATE TABLE day_summary (
    date TEXT PRIMARY KEY,
    titles TEXT NOT NULL,
    tags TEXT NOT NULL,
    blocks INTEGER NOT NULL,
    images INTEGER NOT NULL,
    questions_open INTEGER NOT NULL,
    markers INTEGER NOT NULL
  );
  CREATE TABLE files (
    name TEXT PRIMARY KEY,
    size INTEGER NOT NULL,
    mime TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    agent TEXT NOT NULL
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  // 0.4: date to bring a question up in class; the index is rebuilt from the documents, which stay untouched
  (db) => {
    db.exec('ALTER TABLE blocks ADD COLUMN due TEXT; CREATE INDEX blocks_due ON blocks(due) WHERE due IS NOT NULL;');
    const days = db.prepare('SELECT date, doc FROM days').all() as { date: string; doc: string }[];
    for (const d of days) reindexDay(db, d.date, JSON.parse(d.doc));
  },
];

export const SCHEMA_VERSION = MIGRATIONS.length;

/**
 * Opens and migrates the database. With `appVersion` (the server, not tests and tools) a copy of the old state is
 * written to backups/db first when the schema is older or the program version changed: the way back after an
 * update. The name starts with the time like every backup, so "newest" stays right, and it is never pruned.
 */
export function openDb(file: string, opts: { appVersion?: string } = {}): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec(
    'PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;',
  );
  if (opts.appVersion) snapshotBeforeUpdate(db, file, opts.appVersion);
  migrate(db);
  if (opts.appVersion) setSetting(db, 'app_version', opts.appVersion);
  return db;
}

function snapshotBeforeUpdate(db: DatabaseSync, file: string, appVersion: string): void {
  const schema = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (schema === 0) return; // new database
  if (schema > MIGRATIONS.length) return; // migrate() refuses it; a copy would only be mistaken for a way back
  const days = (db.prepare('SELECT count(*) AS n FROM days').get() as { n: number }).n;
  const files = (db.prepare('SELECT count(*) AS n FROM files').get() as { n: number }).n;
  const before = schema >= 1 ? getSetting(db, 'app_version') : undefined;
  // no version stored: written by 0.6.0 or older, so this is the first start after an update
  const changed = schema < MIGRATIONS.length || before !== appVersion;
  if (!changed || days + files === 0) return;
  const dir = join(dirname(file), 'backups', 'db');
  mkdirSync(dir, { recursive: true });
  const suffix = `-vor-${appVersion.replace(/[^0-9A-Za-z.-]/g, '_')}.sqlite`;
  for (const f of readdirSync(dir)) if (f.endsWith('.sqlite.tmp')) rmSync(join(dir, f)); // a copy cut off by a crash
  // a start that keeps failing (and a restart policy retrying it) adds no copy while the data stay the same
  const state = fingerprint(db);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(suffix))) {
    const other = snapshotState(join(dir, f));
    if (other === state) return;
    if (other === null) renameSync(join(dir, f), join(dir, `${f}.defekt`)); // never chosen for a restore
  }
  // with milliseconds and never an existing name: a second update in the same second must not replace the first copy
  const nameAt = (t: number) => join(dir, `lernpilot-${new Date(t).toISOString().replace(/:/g, '-')}${suffix}`);
  let t = Date.now();
  while (existsSync(nameAt(t))) t++;
  const target = nameAt(t);
  // written under another name and checked first: VACUUM INTO can leave a partial file when cut off
  db.exec(`VACUUM INTO '${(target + '.tmp').replace(/'/g, "''")}'`);
  if (snapshotState(target + '.tmp') !== state) {
    rmSync(target + '.tmp');
    throw new Error(
      `Die Sicherung vor dem Update ließ sich nicht prüfen (${target}). Die Datenbank bleibt unverändert.`,
    );
  }
  renameSync(target + '.tmp', target);
}

/** Content of the database apart from sign-ins, as a hash: equal means a copy holds the same entries. */
function fingerprint(db: DatabaseSync): string {
  const hash = createHash('sha256');
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'sessions' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name",
    )
    .all() as { name: string }[];
  for (const { name } of tables) {
    hash.update(`\0${name}\0`);
    for (const row of db.prepare(`SELECT * FROM "${name}"`).iterate()) hash.update(JSON.stringify(row));
  }
  return hash.digest('hex');
}

/** The fingerprint of a snapshot file, or null when it is not a complete database. */
function snapshotState(path: string): string | null {
  let copy: DatabaseSync | undefined;
  try {
    copy = new DatabaseSync(path, { readOnly: true });
    const check = copy.prepare('PRAGMA quick_check').get() as { quick_check: string };
    return check.quick_check === 'ok' ? fingerprint(copy) : null;
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_SQLITE_ERROR') return null; // not a database (cut off, overwritten)
    throw e;
  } finally {
    copy?.close();
  }
}

export function migrate(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  const current = row.user_version;
  if (current > MIGRATIONS.length)
    throw new Error(`Datenbank ist neuer (Schema ${current}) als dieses Programm (${MIGRATIONS.length}).`);
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      const step = MIGRATIONS[v];
      if (typeof step === 'string') db.exec(step);
      else step(db);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

const now = () => new Date().toISOString();

export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function getDay(db: DatabaseSync, date: IsoDate): Day | null {
  const r = db.prepare('SELECT date, revision, doc, meta, updated_at FROM days WHERE date = ?').get(date) as
    | { date: string; revision: number; doc: string; meta: string; updated_at: string }
    | undefined;
  if (!r) return null;
  return {
    date: r.date,
    revision: r.revision,
    doc: JSON.parse(r.doc),
    meta: JSON.parse(r.meta),
    updatedAt: r.updated_at,
  };
}

/** Days with content between from and to (inclusive), oldest first. */
export function listDays(db: DatabaseSync, from: IsoDate, to: IsoDate): Day[] {
  const rows = db
    .prepare("SELECT date FROM days WHERE date BETWEEN ? AND ? AND doc != '[]' ORDER BY date")
    .all(from, to) as { date: string }[];
  return rows.map((r) => getDay(db, r.date) as Day);
}

export type SaveResult = { ok: true; revision: number } | { ok: false; current: Day };

const SNAPSHOT_GAP_MS = 10 * 60_000;
/** A save counts as "lots of text disappeared" when the document shrinks below 70 % and by more than 400 characters. */
const LOSS_RATIO = 0.7;
const LOSS_MIN_CHARS = 400;

/**
 * Optimistic concurrency: the write succeeds only if the client edited the revision that is stored.
 * Before overwriting, the previous content is kept as a revision snapshot (at most one per 10 minutes,
 * plus always when a lot of text disappears) so an accidental deletion can be undone.
 */
export function saveDay(
  db: DatabaseSync,
  date: IsoDate,
  baseRevision: number,
  doc: Block[],
  meta: DayMeta,
): SaveResult {
  return tx(db, () => {
    const current = getDay(db, date);
    const currentRevision = current?.revision ?? 0;
    if (currentRevision !== baseRevision) {
      return { ok: false as const, current: current ?? { date, revision: 0, doc: [], meta: {}, updatedAt: '' } };
    }
    if (current) keepSnapshot(db, date, current, doc);
    const revision = currentRevision + 1;
    writeDay(db, date, revision, doc, meta);
    return { ok: true as const, revision };
  });
}

/** Keeps the stored day as a revision before it is overwritten with `doc`, if one is due. Call inside a transaction. */
function keepSnapshot(db: DatabaseSync, date: IsoDate, current: Day, doc: Block[]): void {
  const lastSnapshot = db
    .prepare("SELECT created_at FROM revisions WHERE date = ? AND kind = 'auto' ORDER BY id DESC LIMIT 1")
    .get(date) as { created_at: string } | undefined;
  const oldLength = JSON.stringify(current.doc).length;
  const newLength = JSON.stringify(doc).length;
  const bigLoss = newLength < oldLength * LOSS_RATIO && oldLength - newLength > LOSS_MIN_CHARS;
  const due = !lastSnapshot || Date.now() - Date.parse(lastSnapshot.created_at) >= SNAPSHOT_GAP_MS;
  if (due || bigLoss) addRevision(db, date, current, bigLoss ? 'vor-loeschung' : 'auto');
}

export type QuestionChange = { status?: 'offen' | 'geklaert'; wiedervorlage?: IsoDate | '' };

/** Changes a question from a list (answered, postponed), without the client sending the whole document. */
export function updateQuestion(
  db: DatabaseSync,
  date: IsoDate,
  blockId: string,
  change: QuestionChange,
): number | null {
  return tx(db, () => {
    const day = getDay(db, date);
    if (!day) return null;
    const before = structuredClone(day);
    let found = false;
    const walk = (blocks: Block[]) => {
      for (const block of blocks) {
        if (block.id === blockId && block.type === 'callout' && block.props?.kind === 'frage') {
          block.props = { ...block.props, ...change };
          found = true;
        }
        if (block.children) walk(block.children);
      }
    };
    walk(day.doc);
    if (!found) return null;
    keepSnapshot(db, date, before, day.doc);
    const revision = day.revision + 1;
    writeDay(db, date, revision, day.doc, day.meta);
    return revision;
  });
}

/** The one place that writes a day; keeps the search index in step. Call inside a transaction. */
function writeDay(db: DatabaseSync, date: IsoDate, revision: number, doc: Block[], meta: DayMeta): void {
  const at = now();
  db.prepare(
    `INSERT INTO days (date, revision, doc, meta, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET revision = excluded.revision, doc = excluded.doc, meta = excluded.meta,
       updated_at = excluded.updated_at`,
  ).run(date, revision, JSON.stringify(doc), JSON.stringify(meta ?? {}), at, at);
  reindexDay(db, date, doc);
}

export function addRevision(
  db: DatabaseSync,
  date: IsoDate,
  day: Pick<Day, 'revision' | 'doc' | 'meta'>,
  kind: string,
): number {
  const r = db
    .prepare('INSERT INTO revisions (date, revision, doc, meta, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(date, day.revision, JSON.stringify(day.doc), JSON.stringify(day.meta ?? {}), kind, now());
  return Number(r.lastInsertRowid);
}

export function listRevisions(db: DatabaseSync, date: IsoDate) {
  return db
    .prepare(
      'SELECT id, revision, kind, created_at AS createdAt, length(doc) AS size FROM revisions WHERE date = ? ORDER BY id DESC LIMIT 200',
    )
    .all(date);
}

export function getRevisionById(db: DatabaseSync, id: number) {
  const r = db.prepare('SELECT id, date, revision, doc, meta, kind, created_at FROM revisions WHERE id = ?').get(id) as
    | { id: number; date: string; revision: number; doc: string; meta: string; kind: string; created_at: string }
    | undefined;
  return (
    r && {
      id: r.id,
      date: r.date,
      revision: r.revision,
      doc: JSON.parse(r.doc) as Block[],
      meta: JSON.parse(r.meta) as DayMeta,
      kind: r.kind,
      createdAt: r.created_at,
    }
  );
}

/** Thin out old automatic snapshots: after 7 days keep the last one per day. Conflict copies stay. */
export function pruneRevisions(db: DatabaseSync): number {
  const cutoff = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const r = db
    .prepare(
      `DELETE FROM revisions WHERE kind = 'auto' AND created_at < ? AND id NOT IN (
         SELECT max(id) FROM revisions WHERE kind = 'auto' GROUP BY date, substr(created_at, 1, 10))`,
    )
    .run(cutoff);
  return Number(r.changes);
}

export function reindexDay(db: DatabaseSync, date: IsoDate, doc: Block[]): void {
  const { entries, sections } = indexDocument(doc);
  db.prepare('DELETE FROM blocks WHERE date = ?').run(date);
  db.prepare('DELETE FROM blocks_fts WHERE date = ?').run(date);
  db.prepare('DELETE FROM tag_sections WHERE date = ?').run(date);
  const ib = db.prepare(
    'INSERT OR REPLACE INTO blocks (date, id, ord, kind, status, due, heading, text, tags, image) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const fi = db.prepare('INSERT INTO blocks_fts (text, heading, tags, date, id) VALUES (?, ?, ?, ?, ?)');
  for (const e of entries) {
    ib.run(date, e.id, e.ord, e.kind, e.status, e.due, e.heading, e.text, e.tags.join(' '), e.image);
    fi.run(e.text, e.heading, e.tags.map((t) => '#' + t).join(' '), date, e.id);
  }
  const is = db.prepare(
    'INSERT INTO tag_sections (date, tag, anchor, heading, excerpt, images, ord) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  for (const s of sections) is.run(date, s.tag, s.anchor, s.heading, s.excerpt, JSON.stringify(s.images), s.ord);
  const tags = [...new Set(entries.flatMap((e) => e.tags))];
  db.prepare(
    'INSERT OR REPLACE INTO day_summary (date, titles, tags, blocks, images, questions_open, markers) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    date,
    JSON.stringify(documentTitles(doc)),
    JSON.stringify(tags),
    entries.length,
    entries.filter((e) => e.kind === 'bild').length,
    entries.filter((e) => e.kind === 'frage' && e.status !== 'geklaert').length,
    entries.filter((e) => isMarkerKind(e.kind)).length,
  );
}

export function getSetting(db: DatabaseSync, key: string): string | undefined {
  return (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;
}

export function setSetting(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}
