// The ways back: each writes a NEW data folder the older version opens and lists every change; the source
// folder is only read.
// - to 0.5: 0.5 does not know the live preview (0.6). It goes; the code it showed stays in the code blocks.
// - to 0.4: 0.4 does not know columns (0.5). Their blocks stand one below the other, left column first.
// - to 0.3: 0.3 refuses a schema 2 database, and it drops image markings and Wiedervorlage dates when it saves:
//   both become visible text first (columns as for 0.4).
import { cpSync, existsSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { annotationTexts, parseAnnotations } from '../shared/annotations.ts';
import type { IsoDate } from '../shared/calendar.ts';
import { isIsoDate } from '../shared/calendar.ts';
import { aboutBlock, type Block, blockExcerpt, withoutColumns } from '../shared/document.ts';
import { APP_NAME } from '../shared/product.ts';
import { reindexDay } from './db.ts';
import { runningServer } from './instance.ts';

export type DowngradeChange = { date: string; block: string; was: string };
/** `versions`: how many saved versions had their columns put one below the other, per day */
export type DowngradeReport = {
  target: string;
  days: number;
  changes: DowngradeChange[];
  versions: number;
  versionsByDay: Record<string, number>;
};

const SKIP = new Set(['lernpilot.db', 'lernpilot.db-wal', 'lernpilot.db-shm', 'server.lock']);
const german = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** Turns what 0.3 cannot keep into text it shows; returns what was changed. */
function convert(date: string, blocks: Block[], changes: DowngradeChange[], root: Block[] = blocks): void {
  for (const b of blocks) {
    const props = b.props as Record<string, unknown> | undefined;
    // "Frage dazu": 0.3 has no link to the block; where the question no longer stands below it, say what it was about
    if (props && 'about' in props) {
      const about = aboutBlock(root, b.id);
      if (about && !about.adjacent && Array.isArray(b.content)) {
        const excerpt = blockExcerpt(about.block);
        b.content.push({ type: 'text', text: ` (zu: „${excerpt}“)`, styles: {} });
        changes.push({ date, block: b.id, was: `Bezug auf „${excerpt}“` });
      }
      delete props.about;
    }
    if (props && typeof props.annotations === 'string' && props.annotations !== '') {
      const n = parseAnnotations(props.annotations)?.shapes.length ?? 0;
      const texts = annotationTexts(props.annotations);
      const quoted = texts.map((t) => `„${t}“`).join(', ');
      if (n) {
        const note = `[${n} ${n === 1 ? 'Markierung' : 'Markierungen'} aus 0.4${quoted ? ': ' + quoted : ''}]`;
        props.caption = [String(props.caption ?? ''), note].filter(Boolean).join(' ');
        changes.push({
          date,
          block: b.id,
          was: `${n} ${n === 1 ? 'Markierung' : 'Markierungen'}${quoted ? ` (${quoted})` : ''}`,
        });
      }
      delete props.annotations;
    }
    if (props && 'wiedervorlage' in props) {
      const due = props.wiedervorlage;
      if (isIsoDate(due)) {
        if (props.status !== 'geklaert' && Array.isArray(b.content))
          b.content.push({ type: 'text', text: ` (nachfragen am ${german(due)})`, styles: {} });
        changes.push({ date, block: b.id, was: `Wiedervorlage ${due}` });
      }
      delete props.wiedervorlage;
    }
    if (b.children?.length) convert(date, b.children, changes, root);
  }
}

/** The live previews of a day, noted as changes; blocks indented below one move up in its place. */
function withoutPreviews(date: string, doc: Block[], changes: DowngradeChange[]): Block[] {
  return doc.flatMap((b) => {
    const children = b.children?.length ? withoutPreviews(date, b.children, changes) : b.children;
    if (b.type !== 'codePreview') return [children === b.children ? b : { ...b, children }];
    changes.push({ date, block: b.id, was: 'Live-Vorschau (der Code steht weiter in den Codeblöcken)' });
    return children ?? [];
  });
}

/** The columns of a day, noted as changes; the day comes back without them (and without live previews). */
function flatten(date: string, input: Block[], changes: DowngradeChange[]): Block[] {
  const doc = withoutPreviews(date, input, changes);
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      if (b.type === 'columnList') {
        const n = b.children?.length ?? 0;
        changes.push({ date, block: b.id, was: `${n} Spalten, jetzt untereinander` });
      }
      if (b.children?.length) walk(b.children);
    }
  };
  walk(doc);
  return withoutColumns(doc);
}

/** Copies the data folder (the database as one consistent copy) after checking schema and integrity. */
function copyFolder(sourceDir: string, targetDir: string, schema: number, from: string) {
  // "C:\\data\\" and "C:\\data" must name the same folder for the copy filter
  const source = resolve(sourceDir);
  const target = resolve(targetDir);
  if (runningServer(source)) throw new Error(`${APP_NAME} läuft noch. Bitte zuerst beenden.`);
  if (existsSync(target)) throw new Error(`Zielordner existiert schon: ${target}`);
  const src = new DatabaseSync(join(source, 'lernpilot.db'), { readOnly: true });
  try {
    const version = (src.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (version !== schema) throw new Error(`Erwartet Schema ${schema} (Version ${from}), gefunden: ${version}`);
    const ok = (src.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
    if (ok !== 'ok') throw new Error('Datenbank ist beschädigt: ' + ok);
    // images, backups and settings files as they are; the database as one consistent copy
    cpSync(source, target, {
      recursive: true,
      filter: (from) => !SKIP.has(relative(source, from)),
    });
    src.exec(`VACUUM INTO '${join(target, 'lernpilot.db').replaceAll("'", "''")}'`);
  } finally {
    src.close();
  }
  return { source, target };
}

/**
 * Applies `convert` to every day in the copy and resolves columns in every version, in one transaction, and
 * lifts the revisions:
 * an open browser or an offline draft still knows the old numbers, so its next save becomes a conflict copy
 * instead of an overwrite of the converted text. `finish` runs in the same transaction.
 */
function convertCopy(
  target: string,
  convert: (date: string, doc: Block[], changes: DowngradeChange[]) => Block[],
  finish: (db: DatabaseSync) => void,
  convertVersion: (date: string, doc: Block[], changes: DowngradeChange[]) => Block[] = flatten,
) {
  const db = new DatabaseSync(join(target, 'lernpilot.db'));
  const changes: DowngradeChange[] = [];
  const versionsByDay: Record<string, number> = {};
  let days = 0;
  try {
    db.exec('BEGIN');
    const rows = db.prepare('SELECT date, doc FROM days ORDER BY date').all() as { date: IsoDate; doc: string }[];
    const save = db.prepare('UPDATE days SET doc = ? WHERE date = ?');
    for (const r of rows) {
      const before = changes.length;
      const doc = convert(r.date, JSON.parse(r.doc) as Block[], changes);
      if (changes.length > before) {
        save.run(JSON.stringify(doc), r.date);
        reindexDay(db, r.date, doc);
      }
      days++;
    }
    // a version restored later must open in the older app too: its columns go, the rest stays as it was
    const versions = db.prepare('SELECT id, date, doc FROM revisions').all() as {
      id: number;
      date: string;
      doc: string;
    }[];
    const saveVersion = db.prepare('UPDATE revisions SET doc = ? WHERE id = ?');
    for (const v of versions) {
      const noted: DowngradeChange[] = [];
      const doc = convertVersion(v.date, JSON.parse(v.doc) as Block[], noted);
      if (noted.length) {
        saveVersion.run(JSON.stringify(doc), v.id);
        versionsByDay[v.date] = (versionsByDay[v.date] ?? 0) + 1;
      }
    }
    db.exec('UPDATE days SET revision = revision + (SELECT coalesce(max(revision), 0) + 1 FROM days)');
    finish(db);
    db.exec('COMMIT');
    const ok = (db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
    if (ok !== 'ok') throw new Error('Neue Datenbank ist beschädigt: ' + ok);
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw e;
  } finally {
    db.close();
  }
  const versions = Object.values(versionsByDay).reduce((a, b) => a + b, 0);
  return { days, changes, versions, versionsByDay };
}

const versionLines = (byDay: Record<string, number>, what = 'Spalten untereinander') =>
  Object.entries(byDay)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, n]) => `- ${n} ${n === 1 ? 'Version' : 'Versionen'} des Tages ${date}: ${what}`);

export function downgradeTo05(sourceDir: string, targetDir: string): DowngradeReport {
  const { source, target } = copyFolder(sourceDir, targetDir, 2, '0.6');
  const { days, changes, versions, versionsByDay } = convertCopy(target, withoutPreviews, () => {}, withoutPreviews);
  const lines = [
    '# Rückweg zu LernPilot 0.5',
    '',
    `Erstellt ${new Date().toISOString()} aus \`${source}\` (bleibt unverändert).`,
    `${days} ${days === 1 ? 'Tag' : 'Tage'} übernommen. Live-Vorschauen sind entfernt, ihr Code steht weiter in den Codeblöcken:`,
    '',
    ...(changes.length ? changes.map((c) => `- ${c.date}, Block \`${c.block}\`: ${c.was}`) : ['- nichts']),
    '',
    'Auch in den Versionen der Tage, damit 0.5 jede Version wiederherstellen kann:',
    '',
    ...(versions
      ? versionLines(versionsByDay, 'Live-Vorschau entfernt')
      : ['- keine Version hatte eine Live-Vorschau']),
  ];
  writeFileSync(join(target, 'RUECKWEG-0.5.md'), lines.join('\n') + '\n');
  return { target, days, changes, versions, versionsByDay };
}

export function downgradeTo04(sourceDir: string, targetDir: string): DowngradeReport {
  const { source, target } = copyFolder(sourceDir, targetDir, 2, '0.5');
  const { days, changes, versions, versionsByDay } = convertCopy(target, flatten, () => {});
  const lines = [
    '# Rückweg zu LernPilot 0.4',
    '',
    `Erstellt ${new Date().toISOString()} aus \`${source}\` (bleibt unverändert).`,
    `${days} ${days === 1 ? 'Tag' : 'Tage'} übernommen. Spalten stehen jetzt untereinander, links zuerst; kein Inhalt fehlt:`,
    '',
    ...(changes.length ? changes.map((c) => `- ${c.date}, Block \`${c.block}\`: ${c.was}`) : ['- nichts']),
    '',
    'Auch in den Versionen der Tage sind Spalten aufgelöst, damit 0.4 jede Version wiederherstellen kann:',
    '',
    ...(versions ? versionLines(versionsByDay) : ['- keine Version hatte Spalten']),
  ];
  writeFileSync(join(target, 'RUECKWEG-0.4.md'), lines.join('\n') + '\n');
  return { target, days, changes, versions, versionsByDay };
}

export function downgradeTo03(sourceDir: string, targetDir: string): DowngradeReport {
  const { source, target } = copyFolder(sourceDir, targetDir, 2, '0.4');
  const { days, changes, versions, versionsByDay } = convertCopy(
    target,
    (date, doc, changes) => {
      const flat = flatten(date, doc, changes);
      convert(date, flat, changes);
      return flat;
    },
    // schema 2 added only this index column; without it the database is schema 1 again
    (db) => db.exec('DROP INDEX IF EXISTS blocks_due; ALTER TABLE blocks DROP COLUMN due; PRAGMA user_version = 1;'),
  );

  const lines = [
    '# Rückweg zu LernPilot 0.3',
    '',
    `Erstellt ${new Date().toISOString()} aus \`${source}\` (bleibt unverändert, Schema 2).`,
    `${days} ${days === 1 ? 'Tag' : 'Tage'} übernommen. In Text umgewandelt, weil 0.3 es beim Speichern verwerfen würde:`,
    '',
    ...(changes.length ? changes.map((c) => `- ${c.date}, Block \`${c.block}\`: ${c.was}`) : ['- nichts']),
    '',
    'Die Originale stehen im 0.4-Ordner; die Versionen eines Tages bleiben wie sie waren, nur Spalten stehen untereinander:',
    '',
    ...(versions ? versionLines(versionsByDay) : ['- keine Version hatte Spalten']),
  ];
  writeFileSync(join(target, 'RUECKWEG-0.3.md'), lines.join('\n') + '\n');
  return { target, days, changes, versions, versionsByDay };
}
