// Update check: compares the newest snapshot of a backup folder (opened read-only) with a data folder
// restored from it, before and after the new version ran on it. Exit code 1 on any difference.
// usage: node tools/release/compare-copy.mjs <backupFolder> <restoredDataFolder>
// Revisions are expected to be higher in the copy: a restore lifts them on purpose (server/restore.ts).
// After an update: node tools/release/compare-copy.mjs <copyBefore>\lernpilot.db <dataFolder> --gleiche-revisionen
// takes that database file itself and expects the same revisions (nothing was restored).
// --schema <n>: the copy is expected on schema n (an update with a migration).
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const sameRevisions = process.argv.includes('--gleiche-revisionen');
// an update that migrates: --schema 2 expects the copy on that schema, everything else unchanged
const schemaAt = process.argv.indexOf('--schema');
const expectSchema = schemaAt > 0 ? Number(process.argv[schemaAt + 1]) : null;
const [source, home] = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--schema');
const snap = /\.(db|sqlite)$/.test(source)
  ? source
  : join(
      source,
      'db',
      readdirSync(join(source, 'db'))
        .filter((f) => /^lernpilot-.*\.sqlite$/.test(f))
        .sort()
        .at(-1),
    );

function read(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
    const days = db.prepare('SELECT date, revision, doc, meta FROM days ORDER BY date').all();
    const count = (sql) => db.prepare(sql).get().n;
    return {
      integrity,
      schema: db.prepare('PRAGMA user_version').get().user_version,
      days: new Map(days.map((d) => [d.date, { revision: d.revision, hash: sha(d.doc + '|' + d.meta), doc: d.doc }])),
      revisions: count('SELECT count(*) AS n FROM revisions'),
      conflicts: count("SELECT count(*) AS n FROM revisions WHERE kind = 'konflikt'"),
      files: db.prepare('SELECT name FROM files ORDER BY name').all().map((r) => r.name),
      blocks: count('SELECT count(*) AS n FROM blocks'),
    };
  } finally {
    db.close();
  }
}
const sha = (s) => createHash('sha256').update(s).digest('hex');

const a = read(snap);
const b = read(join(home, 'lernpilot.db'));
const problems = [];
const check = (ok, msg) => {
  if (!ok) problems.push(msg);
};
check(a.integrity === 'ok' && b.integrity === 'ok', `integrity ${a.integrity} / ${b.integrity}`);
check(b.schema === (expectSchema ?? a.schema), `Schema ${a.schema} / ${b.schema}`);
check(a.days.size === b.days.size, `Tage ${a.days.size} / ${b.days.size}`);
for (const [date, d] of a.days) {
  const r = b.days.get(date);
  check(r && r.hash === d.hash, `Inhalt von ${date} weicht ab`);
  if (sameRevisions) check(r && r.revision === d.revision, `Revision von ${date} geändert`);
  else check(r && r.revision > d.revision, `Revision von ${date} nicht angehoben`);
}
check(a.revisions === b.revisions, `Versionen ${a.revisions} / ${b.revisions}`);
check(a.blocks === b.blocks, `Index-Blöcke ${a.blocks} / ${b.blocks}`);
check(a.files.join() === b.files.join(), 'Dateiliste weicht ab');
for (const name of b.files) {
  const path = join(home, 'files', name);
  const ok = existsSync(path) && sha(readFileSync(path)) === name.split('.')[0];
  check(ok, `Datei ${name} fehlt oder Prüfsumme falsch`);
}
const referenced = new Set();
for (const d of b.days.values()) for (const m of d.doc.matchAll(/\/files\/([0-9a-f]{64}\.[a-z]+)/g)) referenced.add(m[1]);
for (const name of referenced) check(b.files.includes(name), `im Text verwendet, aber nicht gesichert: ${name}`);

console.log(
  JSON.stringify({
    sicherung: snap,
    integritaet: `${a.integrity} / ${b.integrity}`,
    schema: a.schema,
    tage: a.days.size,
    indexBloecke: a.blocks,
    versionen: a.revisions,
    konfliktkopien: a.conflicts,
    dateien: a.files.length,
    imTextVerwendet: referenced.size,
  }),
);
console.log(problems.length ? 'PROBLEME:\n- ' + problems.join('\n- ') : 'Vergleich ok: Inhalte, Versionen, Index und Bilder identisch');
process.exit(problems.length ? 1 : 0);
