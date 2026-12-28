// Backup file, restore inside the running app and undo (ADR 0010), with synthetic notes of every kind.
// Compared are the rows and the bytes, not only that something exists.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Writable } from 'node:stream';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { runBackups } from '../server/backup.ts';
import { writeBackupFile } from '../server/backupFile.ts';
import { openDb } from '../server/db.ts';
import { applyRestore, prepareRestore, restoreBackupFile } from '../server/restore.ts';
import { DOC_FORMAT } from '../shared/document.ts';
import { makeApp } from './helpers.ts';
import { FIXTURE_DAYS, fileName, png, seedNotes } from './notes-fixture.ts';

type App = Awaited<ReturnType<typeof makeApp>>;

const callOn =
  ({ app, h }: App) =>
  async (method: string, url: string, body?: unknown, contentType?: string) => {
    const r = await app.inject({
      method: method as 'GET',
      url,
      headers: contentType ? { ...h, 'content-type': contentType } : h,
      ...(body === undefined ? {} : { payload: body as string }),
    });
    let json: unknown = null;
    try {
      json = r.json();
    } catch {
      // a file or an empty answer
    }
    return { status: r.statusCode, json, raw: r.rawPayload };
  };

/** The notes of an installation as rows: what a restore has to bring back unchanged. */
function snapshotRows(db: DatabaseSync) {
  const rows = (sql: string) => db.prepare(sql).all();
  return {
    days: rows('SELECT date, doc, meta, created_at, updated_at FROM days ORDER BY date'),
    revisions: rows('SELECT id, date, revision, doc, meta, kind, created_at FROM revisions ORDER BY id'),
    files: rows('SELECT name, size, mime, created_at FROM files ORDER BY name'),
    settings: rows("SELECT key, value FROM settings WHERE key IN ('preferences', 'review_ratings') ORDER BY key"),
    blocks: rows('SELECT date, id, kind, status, heading, text, tags, image FROM blocks ORDER BY date, id'),
  };
}

const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

async function seeded() {
  const a = await makeApp();
  const { files } = await seedNotes(callOn(a));
  return { ...a, files };
}

async function download(a: App): Promise<Buffer> {
  const r = await a.app.inject({ method: 'GET', url: '/api/backup.zip', headers: a.h });
  expect(r.statusCode).toBe(200);
  expect(r.headers['content-type']).toBe('application/zip');
  return r.rawPayload;
}

const upload = (a: App, zip: Buffer) =>
  a.app.inject({
    method: 'PUT',
    url: '/api/restore/file',
    headers: { ...a.h, 'content-type': 'application/zip' },
    payload: zip,
  });

describe('Sicherungsdatei', () => {
  it('enthält alle Daten und Dateien, aber keine Anmeldungen, kein Passwort und keinen Sicherungsstatus', async () => {
    const a = await seeded();
    await runBackups(a.db, a.home, []);
    const entries = unzipSync(await download(a));
    const manifest = JSON.parse(Buffer.from(entries['manifest.json']).toString('utf8'));
    expect(manifest.format).toBe('lernpilot-sicherung');
    expect(manifest.missingFiles).toEqual([]);
    expect(manifest.content).toMatchObject({ days: 3, questions: 2, keySentences: 1, ratings: 2, files: 5 });
    for (const f of a.files)
      expect(Buffer.from(entries[`files/${f}`]).equals(readFileSync(join(a.home, 'files', f)))).toBe(true);

    const dbBytes = Buffer.from(entries[manifest.database.path]);
    expect(createHash('sha256').update(dbBytes).digest('hex')).toBe(manifest.database.sha256);
    const path = join(mkdtempSync(join(tmpdir(), 'lernpilot-zip-')), 'db.sqlite');
    writeFileSync(path, dbBytes);
    const copy = new DatabaseSync(path, { readOnly: true });
    const keys = (copy.prepare('SELECT key FROM settings ORDER BY key').all() as { key: string }[]).map((r) => r.key);
    expect(keys).toEqual(['preferences', 'review_ratings']);
    expect((copy.prepare('SELECT count(*) AS n FROM sessions').get() as { n: number }).n).toBe(0);
    expect(snapshotRows(copy)).toEqual(snapshotRows(a.db));
    copy.close();
    // the password hash is not left behind in free pages either
    const hash = (a.db.prepare("SELECT value FROM settings WHERE key = 'password'").get() as { value: string }).value;
    expect(dbBytes.includes(Buffer.from(hash.split('$')[3]))).toBe(false);
  });
});

describe('Wiederherstellen in der App', () => {
  it('bringt eine Sicherungsdatei vollständig in eine frische Installation, Passwort und Anmeldung bleiben', async () => {
    const a = await seeded();
    const zip = await download(a);
    const b = await makeApp({ password: 'anderes-passwort-1' });

    const check = await upload(b, zip);
    expect(check.statusCode).toBe(200);
    const plan = check.json();
    expect(plan.problems).toEqual([]);
    expect(plan.missingFiles).toBe(0);
    expect(plan.externalImages).toBe(1);
    expect(plan.source.kind).toBe('datei');
    expect(plan.content).toMatchObject({
      days: 3,
      versions: 2,
      files: 5,
      questions: 2,
      keySentences: 1,
      ratings: 2,
      tags: 2,
    });

    const wrong = await b.app.inject({
      method: 'POST',
      url: '/api/restore/apply',
      headers: b.h,
      payload: { id: plan.id, password: 'geheim-123' },
    });
    expect(wrong.statusCode).toBe(403);
    expect((b.db.prepare('SELECT count(*) AS n FROM days').get() as { n: number }).n).toBe(0);

    const done = await b.app.inject({
      method: 'POST',
      url: '/api/restore/apply',
      headers: b.h,
      payload: { id: plan.id, password: 'anderes-passwort-1' },
    });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ days: 3, versions: 2, files: 5, missingFiles: 0, filesCopied: 5 });

    expect(snapshotRows(b.db)).toEqual(snapshotRows(a.db));
    for (const f of a.files) expect(sha(join(b.home, 'files', f))).toBe(sha(join(a.home, 'files', f)));
    // revisions lifted: a device that still had this installation open gets a conflict copy, not an overwrite
    const rev = (db: DatabaseSync, d: string) =>
      (db.prepare('SELECT revision FROM days WHERE date = ?').get(d) as { revision: number }).revision;
    for (const d of FIXTURE_DAYS) expect(rev(b.db, d)).toBeGreaterThan(rev(a.db, d) + 1_000_000);

    // still signed in, with the password of this installation
    const call = callOn(b);
    expect((await call('GET', '/api/days/2026-12-14')).status).toBe(200);
    const login = await b.app.inject({
      method: 'POST',
      url: '/api/login',
      headers: { host: 'localhost:8430', origin: 'http://localhost:8430' },
      payload: { password: 'anderes-passwort-1' },
    });
    expect(login.statusCode).toBe(200);
    // search index, questions, review and settings work on the restored data
    expect(JSON.stringify((await call('GET', '/api/search?q=Hauptachse')).json)).toContain('2026-12-14');
    expect(JSON.stringify((await call('GET', '/api/review?art=beides')).json)).toContain('unsicher');
    expect((await call('GET', '/api/preferences')).json).toMatchObject({ codeLanguages: { preferred: 'python' } });
    const img = await b.app.inject({ method: 'GET', url: `/files/${a.files[0]}`, headers: b.h });
    expect(img.statusCode).toBe(200);
    expect(img.rawPayload.equals(readFileSync(join(a.home, 'files', a.files[0])))).toBe(true);
    // the last restore is shown in the settings, with the way back
    const status = (await call('GET', '/api/status')).json as { lastRestore: { safetyCopy: string } };
    expect(status.lastRestore.safetyCopy).toMatch(/-vor-wiederherstellung\.sqlite$/);
    // what a page asks after a lost connection: not running any more, and this restore is the last one
    const state = (await call('GET', '/api/restore/state')).json as { busy: boolean; last: { safetyCopy: string } };
    expect(state).toMatchObject({ busy: false, last: { safetyCopy: status.lastRestore.safetyCopy } });
  });

  it('macht eine Wiederherstellung rückgängig und wieder rückgängig, ohne Dialog und nach einem Neustart', async () => {
    const a = await seeded();
    const zip = await download(a);
    const b = await makeApp();
    const call = callOn(b);
    await call('PUT', '/api/days/2026-12-18', {
      format: DOC_FORMAT,
      baseRevision: 0,
      doc: [
        {
          id: 'x',
          type: 'paragraph',
          props: {},
          content: [{ type: 'text', text: 'Nur in B', styles: {} }],
          children: [],
        },
      ],
    });
    const before = snapshotRows(b.db);
    const plan = (await upload(b, zip)).json();
    await call('POST', '/api/restore/apply', { id: plan.id, password: 'geheim-123' });
    expect(snapshotRows(b.db).days).toEqual(snapshotRows(a.db).days);

    // a restart in between: the way back is stored with the data, not in the dialog
    await b.app.close();
    b.db.close();
    const b2 = await makeApp({ home: b.home });
    const call2 = callOn(b2);
    expect((await call2('POST', '/api/restore/undo', { password: 'falsch-falsch' })).status).toBe(403);
    const undo = await call2('POST', '/api/restore/undo', { password: 'geheim-123' });
    expect(undo.status).toBe(200);
    expect(undo.json).toMatchObject({ source: { kind: 'rueckgaengig' } });
    const back = snapshotRows(b2.db);
    expect(back.days.map((d) => (d as { date: string }).date)).toEqual(['2026-12-18']);
    expect(back.days[0]).toMatchObject({ doc: (before.days[0] as { doc: string }).doc });
    // undo again = the restored state again; nothing was lost on the way
    expect((await call2('POST', '/api/restore/undo', { password: 'geheim-123' })).status).toBe(200);
    expect(snapshotRows(b2.db).days).toEqual(snapshotRows(a.db).days);
    const copies = readdirSync(join(b.home, 'backups', 'db')).filter((f) =>
      f.endsWith('-vor-wiederherstellung.sqlite'),
    );
    expect(copies).toHaveLength(3);
  });

  it('lässt bei einem Fehler mitten im Einspielen alles unverändert', async () => {
    const a = await seeded();
    await runBackups(a.db, a.home, []);
    const snap = readdirSync(join(a.home, 'backups', 'db')).find((f) => f.endsWith('Z.sqlite')) as string;
    const before = snapshotRows(a.db);
    const work = join(mkdtempSync(join(tmpdir(), 'lernpilot-work-')), 'arbeitskopie.sqlite');
    const prepared = await prepareRestore(
      join(a.home, 'backups', 'db', snap),
      [join(a.home, 'backups', 'files'), join(a.home, 'files')],
      { kind: 'automatisch', at: null },
      work,
    );
    // stands for any failure inside the transaction, after the old notes are already deleted
    a.db.exec(
      "CREATE TEMP TRIGGER restore_bricht_ab AFTER INSERT ON main.revisions BEGIN SELECT RAISE(ABORT, 'Testfehler'); END",
    );
    try {
      await expect(applyRestore(a.db, a.home, prepared)).rejects.toThrow('Testfehler');
    } finally {
      a.db.exec('DROP TRIGGER temp.restore_bricht_ab');
    }
    expect(snapshotRows(a.db)).toEqual(before);
    expect(a.db.prepare("SELECT value FROM settings WHERE key = 'last_restore'").get()).toBeUndefined();
  });

  it('ersetzt ein beschädigtes Bild im Datenordner durch die Kopie aus der Sicherung', async () => {
    const a = await seeded();
    const zip = await download(a);
    const name = a.files[0];
    writeFileSync(join(a.home, 'files', name), 'beschädigt');
    const plan = (await upload(a, zip)).json() as { id: string; problems: string[]; missingFiles: number };
    expect(plan).toMatchObject({ problems: [], missingFiles: 0 });
    const done = await callOn(a)('POST', '/api/restore/apply', { id: plan.id, password: 'geheim-123' });
    expect(done.status).toBe(200);
    expect(sha(join(a.home, 'files', name))).toBe(name.split('.')[0]);
  });

  it('macht auch rückgängig, wenn dem Stand davor schon ein Bild fehlte', async () => {
    const a = await seeded();
    const zip = await download(a);
    const call = callOn(a);
    // a picture another device has not sent yet: the day links it, the server does not have it
    const pending = fileName(png(9), 'png');
    const cur = (await call('GET', '/api/days/2026-12-16')).json as { revision: number };
    const doc = [{ id: 'g1', type: 'image', props: { url: `/files/${pending}` }, children: [] }];
    expect(
      (await call('PUT', '/api/days/2026-12-16', { format: DOC_FORMAT, baseRevision: cur.revision, doc })).status,
    ).toBe(200);
    const plan = (await upload(a, zip)).json() as { id: string };
    expect((await call('POST', '/api/restore/apply', { id: plan.id, password: 'geheim-123' })).status).toBe(200);
    const undo = await call('POST', '/api/restore/undo', { password: 'geheim-123' });
    expect(undo.status).toBe(200);
    expect(undo.json).toMatchObject({ missingFiles: 1 });
    expect(JSON.stringify((await call('GET', '/api/days/2026-12-16')).json)).toContain(pending);
  });

  it('nach dem Wiederherstellen wird eine ungesendete Änderung eines anderen Geräts zur Konfliktkopie', async () => {
    const a = await seeded();
    const call = callOn(a);
    const day = (await call('GET', '/api/days/2026-12-15')).json as { revision: number };
    await runBackups(a.db, a.home, []);
    const sources = (await call('GET', '/api/restore/sources')).json as { local: { name: string; kind: string }[] };
    const auto = sources.local.find((s) => s.kind === 'automatisch') as { name: string };
    const plan = (await call('POST', '/api/restore/check', { name: auto.name })).json as { id: string };
    expect((await call('POST', '/api/restore/apply', { id: plan.id, password: 'geheim-123' })).status).toBe(200);
    // the other device still holds the old revision
    const save = await call('PUT', '/api/days/2026-12-15', { format: DOC_FORMAT, baseRevision: day.revision, doc: [] });
    expect(save.status).toBe(409);
    expect(
      (
        await call('POST', '/api/days/2026-12-15/conflict-copy', {
          format: DOC_FORMAT,
          baseRevision: day.revision,
          doc: [],
        })
      ).status,
    ).toBe(200);
    expect((a.db.prepare("SELECT count(*) AS n FROM revisions WHERE kind = 'konflikt'").get() as { n: number }).n).toBe(
      2,
    );
  });
});

describe('Automatische Sicherung und Sicherung vor Update', () => {
  it('sind vollständig wiederherstellbar; die Sicherung vor Update nimmt die Bilder aus dem Datenordner', async () => {
    const a = await seeded();
    const expected = snapshotRows(a.db);
    const results = await runBackups(a.db, a.home, []);
    expect(results?.[0]).toMatchObject({ ok: true, missingFiles: 0, externalImages: 1 });
    await a.app.close();
    a.db.close();
    // the server of the next version starts on the same data: copy before the update, database only
    openDb(join(a.home, 'lernpilot.db'), { appVersion: '0.7.0-beta.1' }).close();
    openDb(join(a.home, 'lernpilot.db'), { appVersion: '0.7.0-beta.2' }).close();
    const b = await makeApp({ home: a.home });
    const call = callOn(b);
    const { local } = (await call('GET', '/api/restore/sources')).json as {
      local: { name: string; kind: string; version?: string; missingFiles: number; problems: string[]; days: number }[];
    };
    // the test data had no version stored, so the first start counts as an update too
    expect(local.map((s) => s.version ?? s.kind)).toEqual(['0.7.0-beta.2', '0.7.0-beta.1', 'automatisch']);
    for (const s of local) expect(s).toMatchObject({ missingFiles: 0, problems: [], days: 3 });

    for (const s of local) {
      // changed meanwhile, so the restore has something to bring back
      const cur = (await call('GET', '/api/days/2026-12-14')).json as { revision: number };
      const changed = await call('PUT', '/api/days/2026-12-14', {
        format: DOC_FORMAT,
        baseRevision: cur.revision,
        doc: [],
      });
      expect(changed.status).toBe(200);
      expect(snapshotRows(b.db).days).not.toEqual(expected.days);
      const plan = (await call('POST', '/api/restore/check', { name: s.name })).json as {
        id: string;
        problems: string[];
      };
      expect(plan.problems).toEqual([]);
      expect((await call('POST', '/api/restore/apply', { id: plan.id, password: 'geheim-123' })).status).toBe(200);
      const rows = snapshotRows(b.db);
      expect({ ...rows, days: rows.days.map((d) => ({ ...(d as object), updated_at: 0 })) }).toEqual({
        ...expected,
        days: expected.days.map((d) => ({ ...(d as object), updated_at: 0 })),
      });
    }
  });

  it('zeigt eine unvollständige Sicherung deutlich und spielt sie nur auf ausdrücklichen Wunsch ein', async () => {
    const a = await seeded();
    await runBackups(a.db, a.home, []);
    const gone = a.files[2];
    rmSync(join(a.home, 'backups', 'files', gone));
    rmSync(join(a.home, 'files', gone));
    const call = callOn(a);
    const { local } = (await call('GET', '/api/restore/sources')).json as {
      local: { name: string; missingFiles: number }[];
    };
    expect(local[0].missingFiles).toBe(1);
    const plan = (await call('POST', '/api/restore/check', { name: local[0].name })).json as {
      id: string;
      missingFiles: number;
      missingExamples: string[];
    };
    expect(plan).toMatchObject({ missingFiles: 1, missingExamples: [gone] });
    const refused = await call('POST', '/api/restore/apply', { id: plan.id, password: 'geheim-123' });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.json)).toMatch(/fehlen.*Nichts wurde geändert/);
    const again = (await call('POST', '/api/restore/check', { name: local[0].name })).json as { id: string };
    const done = await call('POST', '/api/restore/apply', {
      id: again.id,
      password: 'geheim-123',
      allowIncomplete: true,
    });
    expect(done.json).toMatchObject({ missingFiles: 1 });
  });
});

describe('Prüfung hochgeladener Dateien', () => {
  it('weist beschädigte, fremde und zu neue Dateien vor jeder Änderung ab', async () => {
    const a = await seeded();
    const zip = await download(a);
    const b = await makeApp();
    const before = snapshotRows(b.db);

    expect((await upload(b, Buffer.from('kein zip'))).statusCode).toBe(422);
    expect((await upload(b, Buffer.from(zipSync({ 'notizen.txt': strToU8('hallo') })))).json().error).toMatch(
      /keine Tagstep-Sicherung/,
    );
    const entries = unzipSync(zip);
    const f = Object.keys(entries).find((n) => n.startsWith('files/')) as string;
    const tampered = zipSync({ ...entries, [f]: strToU8('anderer Inhalt') });
    expect((await upload(b, Buffer.from(tampered))).json().error).toMatch(/beschädigt/);
    // cut off like a download that broke off: the manifest (last entry) is missing
    expect((await upload(b, zip.subarray(0, Math.floor(zip.length * 0.6)))).statusCode).toBe(422);
    const manifest = JSON.parse(Buffer.from(entries['manifest.json']).toString('utf8'));
    const newer = zipSync({ ...entries, 'manifest.json': strToU8(JSON.stringify({ ...manifest, formatVersion: 99 })) });
    expect((await upload(b, Buffer.from(newer))).json().error).toMatch(/neueren/);
    // anything large outside the format stops the check instead of piling up in memory
    const foreign = zipSync({ ...entries, 'gross.bin': new Uint8Array(2 * 1024 * 1024) });
    expect((await upload(b, Buffer.from(foreign))).json().error).toMatch(/gehört nicht zu einer Sicherung/);
    // an unpacked backup zipped again with its folder around it is fine
    const wrapped = Object.fromEntries(Object.entries(entries).map(([k, v]) => [`lernpilot-sicherung/${k}`, v]));
    expect((await upload(b, Buffer.from(zipSync(wrapped)))).json().problems).toEqual([]);
    expect(snapshotRows(b.db)).toEqual(before);
  });
});

describe('Abgebrochener Download', () => {
  it('räumt die vorläufige Kopie auf, auch wenn der Empfänger nichts mehr annimmt', async () => {
    const a = await seeded();
    // takes the first bytes and then nothing more, like a browser whose download was cancelled
    const stuck = () => {
      const out = new Writable({ highWaterMark: 16, write() {} });
      setTimeout(() => out.destroy(), 50);
      return out;
    };
    await expect(writeBackupFile(a.db, a.home, 'local', stuck)).rejects.toThrow();
    const tmp = join(a.home, 'tmp');
    expect(!existsSync(tmp) || readdirSync(tmp).length === 0).toBe(true);
  });

  it('nimmt als Sicherungsstand nur einen Namen an, keinen Pfad aus dem Ordner hinaus', async () => {
    const a = await seeded();
    const call = callOn(a);
    await runBackups(a.db, a.home, []);
    const dir = join(a.home, 'backups', 'db');
    const [name] = readdirSync(dir);
    writeFileSync(join(a.home, 'fremd.sqlite'), readFileSync(join(dir, name)));
    for (const sep of ['/', '\\']) {
      const path = `lernpilot-2026-12-14T10-00-00Z-vor-${['', '..', '..', '..', 'fremd.sqlite'].join(sep)}`;
      expect((await call('POST', '/api/restore/check', { name: path })).status).toBe(404);
    }
  });

  it('bremst das Raten des Passworts auch in einer angemeldeten Sitzung', async () => {
    const a = await makeApp();
    const call = callOn(a);
    const guess = { password: 'falsch-falsch', current: 'falsch-falsch', next: 'neues-passwort' };
    // one count for both: whoever sits at an open session gets ten tries, not ten per form
    for (let i = 0; i < 5; i++) {
      expect((await call('POST', '/api/restore/undo', guess)).status).toBe(403);
      expect((await call('POST', '/api/password', guess)).status).toBe(401);
    }
    for (const url of ['/api/restore/undo', '/api/password']) expect((await call('POST', url, guess)).status).toBe(429);
  });
});

describe('Wiederherstellen ohne laufenden Server (Infobereich, Kommandozeile)', () => {
  it('bringt auch Dateien mit, auf die nur ein Tag verweist', async () => {
    const a = await seeded();
    // the picture is still linked in the text and on the disk, only its entry in the file list is gone
    a.db.prepare('DELETE FROM files WHERE name = ?').run(a.files[1]);
    const zipPath = join(mkdtempSync(join(tmpdir(), 'lernpilot-datei-')), 'sicherung.zip');
    writeFileSync(zipPath, await download(a));
    const b = await makeApp();
    await b.app.close();
    b.db.close();
    const report = await restoreBackupFile(b.home, zipPath);
    expect(report.filesMissing).toEqual([]);
    expect(sha(join(b.home, 'files', a.files[1]))).toBe(a.files[1].split('.')[0]);
  });

  it('nimmt auch die Sicherungsdatei und behält das aktuelle Passwort', async () => {
    const a = await seeded();
    const zipPath = join(mkdtempSync(join(tmpdir(), 'lernpilot-datei-')), 'sicherung.zip');
    writeFileSync(zipPath, await download(a));
    const b = await makeApp({ password: 'b-passwort-123' });
    const pw = (b.db.prepare("SELECT value FROM settings WHERE key = 'password'").get() as { value: string }).value;
    await b.app.close();
    b.db.close();
    const report = await restoreBackupFile(b.home, zipPath);
    expect(report.filesMissing).toEqual([]);
    const db = openDb(join(b.home, 'lernpilot.db'));
    expect(snapshotRows(db).days).toEqual(snapshotRows(a.db).days);
    expect((db.prepare("SELECT value FROM settings WHERE key = 'password'").get() as { value: string }).value).toBe(pw);
    db.close();
    const tmp = join(b.home, 'tmp');
    expect(!existsSync(tmp) || readdirSync(tmp).length === 0).toBe(true);
  });
});
