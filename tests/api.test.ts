import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { runBackups } from '../server/backup.ts';
import { getDay, openDb, saveDay } from '../server/db.ts';
import { writeExport } from '../server/export.ts';
import { acquireLock, releaseLock } from '../server/instance.ts';
import { restoreBackup } from '../server/restore.ts';
import { DOC_FORMAT } from '../shared/document.ts';
import { callout, code, heading, image, makeApp, ORIGIN, para } from './helpers.ts';

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082',
  'hex',
);
const pngName = createHash('sha256').update(PNG).digest('hex') + '.png';

describe('Zugriffsschutz', () => {
  it('verlangt eine Anmeldung für Daten und Bilder', async () => {
    const { app } = await makeApp();
    const r = await app.inject({ method: 'GET', url: '/api/days/2026-12-14', headers: { host: 'localhost:8430' } });
    expect(r.statusCode).toBe(401);
    const f = await app.inject({ method: 'GET', url: '/files/' + pngName, headers: { host: 'localhost:8430' } });
    expect(f.statusCode).toBe(401);
  });
  it('lehnt fremde Hostnamen und fremde Origins ab', async () => {
    const { app, h } = await makeApp();
    expect(
      (await app.inject({ method: 'GET', url: '/api/health', headers: { host: 'evil.example' } })).statusCode,
    ).toBe(421);
    const r = await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: { ...h, origin: 'http://evil.example' },
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [] },
    });
    expect(r.statusCode).toBe(403);
    expect(
      (await app.inject({ method: 'GET', url: '/api/health', headers: { host: 'pc.example.ts.net' } })).statusCode,
    ).toBe(200);
  });
  it('erlaubt die Passwort-Einrichtung nur einmal', async () => {
    const { app } = await makeApp();
    const again = await app.inject({
      method: 'POST',
      url: '/api/setup',
      headers: { host: 'localhost:8430', origin: ORIGIN },
      payload: { password: 'anders-123' },
    });
    expect(again.statusCode).toBe(409);
  });
  it('meldet mit Passwort an und bremst Rateversuche', async () => {
    const { app } = await makeApp();
    const hdr = { host: 'localhost:8430', origin: ORIGIN };
    expect(
      (await app.inject({ method: 'POST', url: '/api/login', headers: hdr, payload: { password: 'falsch' } }))
        .statusCode,
    ).toBe(401);
    const ok = await app.inject({
      method: 'POST',
      url: '/api/login',
      headers: hdr,
      payload: { password: 'geheim-123' },
    });
    expect(ok.statusCode).toBe(200);
    expect(String(ok.headers['set-cookie'])).toMatch(/HttpOnly/);
    for (let i = 0; i < 10; i++)
      await app.inject({ method: 'POST', url: '/api/login', headers: hdr, payload: { password: 'x' } });
    expect(
      (await app.inject({ method: 'POST', url: '/api/login', headers: hdr, payload: { password: 'geheim-123' } }))
        .statusCode,
    ).toBe(429);
  });
  it.each([
    ['dieser PC', '127.0.0.'],
    ['dieser PC über IPv4 in IPv6', '::ffff:127.0.0.'],
    ['ein Gerät mit IPv6', '2001:db8:1:2::'],
    ['ein Gerät mit ausgeschriebener IPv6', '2001:db8:1:2:a:b:c:'],
  ])('bremst Rateversuche auch mit wechselnder Absenderadresse: %s', async (_name, prefix) => {
    const { app } = await makeApp();
    const login = async (remoteAddress: string, password: string) =>
      (
        await app.inject({
          method: 'POST',
          url: '/api/login',
          headers: { host: 'localhost:8430', origin: ORIGIN },
          payload: { password },
          remoteAddress,
        })
      ).statusCode;
    for (let i = 1; i <= 10; i++) expect(await login(`${prefix}${i}`, 'falsch')).toBe(401);
    expect(await login(`${prefix}99`, 'geheim-123')).toBe(429);
    // another device is not held back
    expect(await login('192.168.1.20', 'geheim-123')).toBe(200);
  });
});

describe('Speichern und Konflikte', () => {
  it('speichert, lädt und erhöht die Revision', async () => {
    const { app, h } = await makeApp();
    const doc = [para('a', 'display: flex → row')];
    const s = await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc, meta: { modul: 'Modul 3', start: '08:30' } },
    });
    expect(s.json()).toEqual({ revision: 1 });
    const g = (await app.inject({ method: 'GET', url: '/api/days/2026-12-14', headers: h })).json();
    expect(g.revision).toBe(1);
    expect(g.doc[0].content[0].text).toBe('display: flex → row');
    expect(g.meta).toEqual({ modul: 'Modul 3', start: '08:30' });
  });
  it('überschreibt nie still: veraltete Revision → 409 mit aktuellem Stand', async () => {
    const { app, h } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [para('a', 'Laptop')] },
    });
    const r = await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [para('a', 'iPhone')] },
    });
    expect(r.statusCode).toBe(409);
    expect(r.json().current.doc[0].content[0].text).toBe('Laptop');
    const c = await app.inject({
      method: 'POST',
      url: '/api/days/2026-12-14/conflict-copy',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [para('a', 'iPhone')] },
    });
    expect(c.statusCode).toBe(200);
    const revs = (await app.inject({ method: 'GET', url: '/api/days/2026-12-14/revisions', headers: h })).json();
    expect(revs.some((x: { kind: string }) => x.kind === 'konflikt')).toBe(true);
  });
  it('sichert vor großem Textverlust einen Stand und kann ihn wiederherstellen', async () => {
    const { app, h } = await makeApp();
    const long = Array.from({ length: 20 }, (_, i) => para('p' + i, 'Wichtige Notiz Nummer ' + i + ' mit etwas Text'));
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-15',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: long },
    });
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-15',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 1, doc: long },
    });
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-15',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 2, doc: [para('x', 'versehentlich gelöscht')] },
    });
    const revs = (await app.inject({ method: 'GET', url: '/api/days/2026-12-15/revisions', headers: h })).json();
    const before = revs.find((r: { kind: string }) => r.kind === 'vor-loeschung');
    expect(before).toBeTruthy();
    // an app from before 0.4 sends no format: it must not put back an old version over newer content
    const old = await app.inject({
      method: 'POST',
      url: '/api/days/2026-12-15/restore',
      headers: h,
      payload: { revisionId: before.id, baseRevision: 3 },
    });
    expect(old.statusCode).toBe(426);
    expect(old.json().current.doc).toHaveLength(1);
    const res = await app.inject({
      method: 'POST',
      url: '/api/days/2026-12-15/restore',
      headers: h,
      payload: { revisionId: before.id, baseRevision: 3, format: DOC_FORMAT },
    });
    expect(res.statusCode).toBe(200);
    const day = (await app.inject({ method: 'GET', url: '/api/days/2026-12-15', headers: h })).json();
    expect(day.doc).toHaveLength(20);
  });
  it('entschärft gefährliche Links', async () => {
    const { app, h } = await makeApp();
    const doc = [
      {
        id: 'l',
        type: 'paragraph',
        props: {},
        content: [{ type: 'link', href: 'javascript:alert(1)', content: [{ type: 'text', text: 'x', styles: {} }] }],
        children: [],
      },
    ];
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc },
    });
    const g = (await app.inject({ method: 'GET', url: '/api/days/2026-12-14', headers: h })).json();
    expect(g.doc[0].content[0].href).toBe('#');
  });
  it('lehnt ungültige Daten ab', async () => {
    const { app, h } = await makeApp();
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/days/2026-02-30',
          headers: h,
          payload: { format: DOC_FORMAT, baseRevision: 0, doc: [] },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/days/2026-12-14',
          headers: h,
          payload: { format: DOC_FORMAT, baseRevision: 0, doc: [{ x: 1 }] },
        })
      ).statusCode,
    ).toBe(400);
  });
});

describe('Suche, Themen, Fragen', () => {
  const doc = [
    heading('h1', 'Prüfen #css #qualität'),
    callout('m1', 'merksatz', 'Erst der Validator, dann jede ID, dann Inline Styles, zuletzt der Tastaturtest'),
    image('i1', '/files/' + pngName, 'Eine Kiste mit Setzlingen'),
    callout('q1', 'frage', 'Welcher Kontrast reicht für kleine Schrift?', { status: 'offen' }),
    heading('h2', 'Notizen ohne Thema'),
    para('p1', 'ganz normaler unstrukturierter Text über justify-content'),
    code('c1', '.box { flex-direction: row-reverse; }'),
  ];
  it('findet Wortteile, Umlaute ohne Akzent, Code und Bildbeschreibungen', async () => {
    const { app, h } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc },
    });
    const q = async (s: string, extra = '') =>
      (await app.inject({ method: 'GET', url: '/api/search?q=' + encodeURIComponent(s) + extra, headers: h })).json();
    expect((await q('ualit')).results.map((r: { id: string }) => r.id)).toContain('h1');
    expect((await q('qualitat')).total).toBeGreaterThan(0);
    expect((await q('row-reverse')).results[0].id).toBe('c1');
    expect((await q('kiste')).results[0].id).toBe('i1');
    expect((await q('justify')).results[0].id).toBe('p1');
    expect((await q('ID')).total).toBeGreaterThan(0);
    expect((await q('Inline', '&kind=merksatz')).results.map((r: { kind: string }) => r.kind)).toEqual(['merksatz']);
    const hit = (await q('Tastaturtest')).results[0];
    expect(hit.snippet).toContain('\u0001');
    expect(hit.date).toBe('2026-12-14');
  });
  it('bildet Themen aus #tags in Überschriften für den ganzen Abschnitt', async () => {
    const { app, h } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc },
    });
    const tags = (await app.inject({ method: 'GET', url: '/api/tags', headers: h })).json();
    expect(tags.map((t: { tag: string }) => t.tag).sort()).toEqual(['css', 'qualität']);
    const sec = (
      await app.inject({ method: 'GET', url: '/api/tags/' + encodeURIComponent('qualität'), headers: h })
    ).json();
    expect(sec.sections[0].anchor).toBe('h1');
    expect(sec.sections[0].heading).toBe('Prüfen');
    expect(sec.sections[0].excerpt).toContain('Validator');
    expect(sec.sections[0].excerpt).not.toContain('justify-content');
    expect(sec.sections[0].images).toEqual(['/files/' + pngName]);
  });
  it('listet offene Fragen und markiert sie als geklärt', async () => {
    const { app, h } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc },
    });
    const open = (await app.inject({ method: 'GET', url: '/api/markers?kind=frage&status=offen', headers: h })).json();
    expect(open.total).toBe(1);
    const p = await app.inject({
      method: 'PATCH',
      url: '/api/days/2026-12-14/blocks/q1',
      headers: h,
      payload: { status: 'geklaert' },
    });
    expect(p.json().revision).toBe(2);
    expect(
      (await app.inject({ method: 'GET', url: '/api/markers?kind=frage&status=offen', headers: h })).json().total,
    ).toBe(0);
    expect(
      (await app.inject({ method: 'GET', url: '/api/markers?kind=frage&status=geklaert', headers: h })).json().total,
    ).toBe(1);
  });
  it('liefert die Woche mit Feiertagen und Tageszusammenfassung', async () => {
    const { app, h } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc },
    });
    const w = (await app.inject({ method: 'GET', url: '/api/week/2026-12-16', headers: h })).json();
    expect(w.week).toBe(51);
    expect(w.days[0].summary.titles).toEqual(['Prüfen', 'Notizen ohne Thema']);
    expect(w.days[0].summary.questionsOpen).toBe(1);
    const xmas = (await app.inject({ method: 'GET', url: '/api/week/2026-12-25', headers: h })).json();
    expect(xmas.days.find((d: { date: string }) => d.date === '2026-12-25').holiday).toBe('1. Weihnachtstag');
  });
});

describe('Dateien', () => {
  it('speichert Bilder nur mit passender Prüfsumme und liefert sie aus', async () => {
    const { app, h } = await makeApp();
    const bad = await app.inject({
      method: 'PUT',
      url: '/files/' + 'a'.repeat(64) + '.png',
      headers: { ...h, 'content-type': 'image/png' },
      payload: PNG,
    });
    expect(bad.statusCode).toBe(422);
    const ok = await app.inject({
      method: 'PUT',
      url: '/files/' + pngName,
      headers: { ...h, 'content-type': 'image/png' },
      payload: PNG,
    });
    expect(ok.statusCode).toBe(201);
    const again = await app.inject({
      method: 'PUT',
      url: '/files/' + pngName,
      headers: { ...h, 'content-type': 'image/png' },
      payload: PNG,
    });
    expect(again.statusCode).toBe(200);
    const g = await app.inject({ method: 'GET', url: '/files/' + pngName, headers: h });
    expect(g.statusCode).toBe(200);
    expect(g.headers['content-type']).toBe('image/png');
    expect(g.rawPayload.equals(PNG)).toBe(true);
    for (const name of ['..%2F..%2Flernpilot.db', '..%5Cbild.png', pngName + '%2F..%2Fbild.png']) {
      const url = '/files/' + name;
      expect((await app.inject({ method: 'GET', url, headers: h })).statusCode).toBe(404);
      const type = { ...h, 'content-type': 'image/png' };
      expect((await app.inject({ method: 'PUT', url, headers: type, payload: PNG })).statusCode).toBe(400);
    }
  });
});

describe('Sicherung, Wiederherstellung, Export', () => {
  it('stellt nach Totalverlust Daten und Bilder aus einem zweiten Ziel wieder her', async () => {
    const second = mkdtempSync(join(tmpdir(), 'lernpilot-zweitziel-'));
    const { app, h, db, home } = await makeApp({ backupTargets: [second] });
    await app.inject({
      method: 'PUT',
      url: '/files/' + pngName,
      headers: { ...h, 'content-type': 'image/png' },
      payload: PNG,
    });
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: {
        format: DOC_FORMAT,
        baseRevision: 0,
        doc: [heading('h', 'Flexbox #css'), image('i', '/files/' + pngName, 'row')],
      },
    });
    const res = await runBackups(db, home, [second]);
    expect(res?.every((r) => r.ok)).toBe(true);
    expect(await runBackups(db, home, [second])).toBeNull(); // unchanged → skipped
    await app.close();
    db.close();

    // simulate a dead server disk: new empty home, restore from the second target only
    const newHome = mkdtempSync(join(tmpdir(), 'lernpilot-neu-'));
    const report = await restoreBackup(newHome, second);
    expect(report.days).toBe(1);
    expect(report.filesRestored).toBe(1);
    expect(report.filesMissing).toEqual([]);
    const restored = openDb(join(newHome, 'lernpilot.db'));
    expect(getDay(restored, '2026-12-14')?.doc[0].content).toBeTruthy();
    expect(existsSync(join(newHome, 'files', pngName))).toBe(true);
    restored.close();
    rmSync(second, { recursive: true, force: true });
  });
  it('verweigert die Wiederherstellung, solange Tagstep läuft, und legt sonst eine Sicherheitskopie an', async () => {
    const { app, h, db, home } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [para('a', 'Stand A')] },
    });
    await runBackups(db, home, []);
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 1, doc: [para('a', 'Stand B')] },
    });
    expect(await acquireLock(home)).toBeNull(); // as the running server does
    await expect(restoreBackup(home, join(home, 'backups'))).rejects.toThrow(/läuft noch/);
    releaseLock(home);
    await app.close();
    db.close();
    const r = await restoreBackup(home, join(home, 'backups'));
    expect(r.safetyCopy).toBeTruthy();
    const back = openDb(join(home, 'lernpilot.db'));
    expect((getDay(back, '2026-12-14')!.doc[0].content as { text: string }[])[0].text).toBe('Stand A');
    back.close();
    expect(readdirSync(home).some((f) => f.startsWith('vor-wiederherstellung-'))).toBe(true);
  });
  it('sichert erneut, wenn nur eine Konfliktkopie dazukam oder ein neues Ziel eingetragen wurde', async () => {
    const { app, h, db, home } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [para('a', 'Server')] },
    });
    expect(await runBackups(db, home, [])).not.toBeNull();
    await app.inject({
      method: 'POST',
      url: '/api/days/2026-12-14/conflict-copy',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [para('a', 'iPhone offline')] },
    });
    expect(await runBackups(db, home, [])).not.toBeNull();
    const second = mkdtempSync(join(tmpdir(), 'lernpilot-neuziel-'));
    expect((await runBackups(db, home, [second]))?.every((r) => r.ok)).toBe(true);
    expect(await runBackups(db, home, [second])).toBeNull();
    rmSync(second, { recursive: true, force: true });
  });
  it('hebt nach einer Wiederherstellung die Revisionen an, damit offene Geräte nichts blind überschreiben', async () => {
    const { app, h, db, home } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [para('a', 'Stand 1')] },
    });
    await runBackups(db, home, []);
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 1, doc: [para('a', 'Stand 2')] },
    });
    await app.close();
    db.close();
    await restoreBackup(home, join(home, 'backups'));
    const back = openDb(join(home, 'lernpilot.db'));
    // a device that still knows revision 2 must get a conflict, not overwrite the restored day
    expect(getDay(back, '2026-12-14')!.revision).toBeGreaterThan(2);
    back.close();
  });
  it('vergibt auch bei wiederholter Wiederherstellung derselben Sicherung keine Revision doppelt', async () => {
    const { app, h, db, home } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [para('a', 'Stand 1')] },
    });
    await runBackups(db, home, []);
    await app.close();
    db.close();
    await restoreBackup(home, join(home, 'backups'));
    // an open device saves once on the restored day and keeps that revision
    const first = openDb(join(home, 'lernpilot.db'));
    const known = getDay(first, '2026-12-14')!.revision;
    const saved = saveDay(first, '2026-12-14', known, [para('a', 'Gerät A')], {});
    expect(saved.ok).toBe(true);
    const deviceRevision = (saved as { revision: number }).revision;
    first.close();
    await restoreBackup(home, join(home, 'backups'));
    const second = openDb(join(home, 'lernpilot.db'));
    // after the second restore the device's revision must not exist again, or its next save would overwrite
    expect(getDay(second, '2026-12-14')!.revision).toBeGreaterThan(deviceRevision);
    second.close();
  });
  it('stellt auch über eine beschädigte Datenbank wieder her, ohne alte Revisionen erneut zu vergeben', async () => {
    const { app, h, db, home } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [para('a', 'Gesichert')] },
    });
    await runBackups(db, home, []);
    await app.close();
    db.close();
    // an earlier restore, after which an open device saved and kept that revision
    await restoreBackup(home, join(home, 'backups'));
    const before = openDb(join(home, 'lernpilot.db'));
    const known = getDay(before, '2026-12-14')!.revision;
    const deviceRevision = (saveDay(before, '2026-12-14', known, [para('a', 'Gerät A')], {}) as { revision: number })
      .revision;
    before.close();
    const { writeFileSync } = await import('node:fs');
    for (const suffix of ['-wal', '-shm']) rmSync(join(home, 'lernpilot.db' + suffix), { force: true });
    writeFileSync(join(home, 'lernpilot.db'), 'kein SQLite mehr');
    await restoreBackup(home, join(home, 'backups'));
    const back = openDb(join(home, 'lernpilot.db'));
    const day = getDay(back, '2026-12-14')!;
    expect((day.doc[0].content as { text: string }[])[0].text).toBe('Gesichert');
    // the old database could not be read, yet the device's revision must not come back
    expect(day.revision).toBeGreaterThan(deviceRevision);
    back.close();
  });
  it('exportiert lesbares Markdown mit Bildern', async () => {
    const { app, h, db, home } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/files/' + pngName,
      headers: { ...h, 'content-type': 'image/png' },
      payload: PNG,
    });
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: {
        format: DOC_FORMAT,
        baseRevision: 0,
        doc: [
          heading('h', 'Flexbox #css', 1),
          callout('q', 'frage', 'Standardwert?', { status: 'offen' }),
          code('c', 'display: flex;'),
          image('i', '/files/' + pngName, 'row'),
          {
            ...image('m', '/files/' + pngName, 'markiert'),
            props: {
              ...image('m', '', '').props,
              url: '/files/' + pngName,
              caption: 'markiert',
              annotations: JSON.stringify({
                aspect: 1,
                shapes: [{ type: 'text', color: '#1f6fd1', width: 0.004, pts: [[0.5, 0.5]], text: 'hier <b>' }],
              }),
            },
          },
        ],
      },
    });
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', (c) => chunks.push(c));
    await writeExport(db, home, out);
    const files = unzipSync(new Uint8Array(Buffer.concat(chunks)));
    const md = strFromU8(files['tage/2026/KW51/2026-12-14.md']);
    expect(md).toContain('# Montag, 14.12.2026');
    expect(md).toContain('## Flexbox #css');
    expect(md).toContain('> **Frage (offen):** Standardwert?');
    expect(md).toContain('```css');
    expect(md).toContain(`![row](../../../bilder/${pngName})`);
    expect(files['bilder/' + pngName]).toEqual(new Uint8Array(PNG)); // the original stays as it is
    // a marked picture gets a copy with the markings drawn in, next to the original
    expect(md).not.toContain('bilder/markiert/2026-12-14_i.svg');
    expect(md).toContain(`![markiert](../../../bilder/${pngName})`);
    expect(md).toContain('![markiert mit Markierungen](../../../bilder/markiert/2026-12-14_m.svg)');
    const svg = strFromU8(files['bilder/markiert/2026-12-14_m.svg']);
    expect(svg).toContain(`href="data:image/png;base64,${PNG.toString('base64')}"`);
    expect(svg).toContain('hier &lt;b&gt;</text>');
    expect(svg).not.toContain('<b>');
    expect(JSON.parse(strFromU8(files['daten/tagstep.json'])).days).toHaveLength(1);
  });

  it('exportiert und liefert einen Zeitraum nur mit seinen Tagen und Bildern', async () => {
    const { app, h } = await makeApp();
    const png2 = Buffer.concat([PNG, Buffer.from('anderes Bild')]);
    const name2 = createHash('sha256').update(png2).digest('hex') + '.png';
    for (const [name, data] of [
      [pngName, PNG],
      [name2, png2],
    ] as const) {
      await app.inject({
        method: 'PUT',
        url: '/files/' + name,
        headers: { ...h, 'content-type': 'image/png' },
        payload: data,
      });
    }
    const put = (date: string, doc: unknown[]) =>
      app.inject({
        method: 'PUT',
        url: '/api/days/' + date,
        headers: h,
        payload: { format: DOC_FORMAT, baseRevision: 0, doc },
      });
    // the image of the second day sits inside a question, as an answer
    await put('2026-12-14', [heading('h', 'Montag'), image('i', '/files/' + pngName, 'eins')]);
    await put('2026-12-15', [
      callout('q', 'frage', 'Warum?', { status: 'geklaert' }, [image('j', '/files/' + name2, 'zwei')]),
    ]);
    await put('2026-12-21', [para('p', 'Nächste Woche')]);

    const zip = await app.inject({ method: 'GET', url: '/api/export.zip?von=2026-12-15&bis=2026-12-18', headers: h });
    expect(zip.statusCode).toBe(200);
    expect(zip.headers['content-disposition']).toContain('tagstep-2026-12-15_bis_2026-12-18.zip');
    const files = unzipSync(new Uint8Array(zip.rawPayload));
    expect(Object.keys(files).filter((f) => f.startsWith('tage/'))).toEqual(['tage/2026/KW51/2026-12-15.md']);
    expect(Object.keys(files).filter((f) => f.startsWith('bilder/'))).toEqual(['bilder/' + name2]);
    expect(JSON.parse(strFromU8(files['daten/tagstep.json'])).days.map((d: { date: string }) => d.date)).toEqual([
      '2026-12-15',
    ]);

    const days = await app.inject({ method: 'GET', url: '/api/days?von=2026-12-14&bis=2026-12-20', headers: h });
    expect(days.json().map((d: { date: string }) => d.date)).toEqual(['2026-12-14', '2026-12-15']);

    for (const q of [
      'von=2026-12-18&bis=2026-12-15',
      'von=2026-12-15',
      'von=2020-01-01&bis=2026-12-15',
      'von=x&bis=y',
    ]) {
      expect((await app.inject({ method: 'GET', url: '/api/export.zip?' + q, headers: h })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: '/api/days?' + q, headers: h })).statusCode).toBe(400);
    }
  });
});

describe('Herkunftsprüfung hinter Tailscale Serve', () => {
  it('akzeptiert die HTTPS-Adresse mit Port auch, wenn der Proxy den Port im Host weglässt', async () => {
    const { app, h } = await makeApp();
    const ts = { ...h, host: 'pc.example.ts.net', origin: 'https://pc.example.ts.net:8443' };
    const r = await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: ts,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [] },
    });
    expect(r.statusCode).toBe(200);
    const evil = await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: { ...ts, origin: 'https://pc.example.ts.net.evil.example' },
      payload: { format: DOC_FORMAT, baseRevision: 1, doc: [] },
    });
    expect(evil.statusCode).toBe(403);
    const none = await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: { ...ts, origin: '' },
      payload: { format: DOC_FORMAT, baseRevision: 1, doc: [] },
    });
    expect(none.statusCode).toBe(403);
  });
  it('setzt das Sitzungs-Cookie über HTTPS als Secure', async () => {
    const { app } = await makeApp();
    const l = await app.inject({
      method: 'POST',
      url: '/api/login',
      headers: { host: 'pc.example.ts.net', origin: 'https://pc.example.ts.net:8443' },
      payload: { password: 'geheim-123' },
    });
    expect(String(l.headers['set-cookie'])).toMatch(/Secure/);
  });
});

describe('Anmeldepflicht lässt sich nicht über kodierte Pfade umgehen', () => {
  it('verlangt die Anmeldung auch für prozentkodierte und umgeschriebene Pfade', async () => {
    const { app } = await makeApp();
    const host = { host: 'localhost', origin: ORIGIN };
    for (const url of [
      '/%61pi/days/2026-12-14',
      '/%61%70%69/days/2026-12-14',
      '/api/session/../days/2026-12-14',
      '/%66iles/' + 'a'.repeat(64) + '.png',
      '/%61pi/export.zip',
    ]) {
      const r = await app.inject({ method: 'GET', url, headers: host });
      expect([401, 404], url).toContain(r.statusCode);
    }
    const put = await app.inject({
      method: 'PUT',
      url: '/%61pi/days/2026-12-14',
      headers: host,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [] },
    });
    expect([401, 404]).toContain(put.statusCode);
  });
});

describe('Abfrageparameter', () => {
  it('nimmt bei ungültigen Zahlen den Standardwert statt mit 500 abzubrechen', async () => {
    const { app, h } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: {
        format: DOC_FORMAT,
        baseRevision: 0,
        doc: [heading('h1', 'Flexbox #css'), para('p1', 'display flex')],
      },
    });
    for (const url of [
      '/api/search?q=flex&limit=abc',
      '/api/search?q=flex&offset=-5',
      '/api/markers?offset=x',
      '/api/tags/css?offset=1.5',
    ]) {
      const r = await app.inject({ method: 'GET', url, headers: h });
      expect(r.statusCode, url).toBe(200);
    }
    const r = await app.inject({ method: 'GET', url: '/api/search?q=flex&limit=abc', headers: h });
    expect(r.json().total).toBe(2);
  });
  it('verträgt doppelte Schlüssel und Sonderzeichen ohne Serverfehler', async () => {
    const { app, h } = await makeApp();
    for (const url of [
      '/api/search?q=a&q=b',
      '/api/search?q=flex&kind=frage&kind=tipp',
      '/api/search?tag=css&tag=html&from=2026-12-01&from=x',
      '/api/markers?kind=frage&kind=tipp&status=offen&status=x',
      '/api/tags/%25',
    ]) {
      const r = await app.inject({ method: 'GET', url, headers: h });
      expect(r.statusCode, url).toBeLessThan(500);
    }
  });
});

describe('Eingaben im Body', () => {
  it('lehnt Passwörter, die kein Text sind, mit 400 oder 401 statt 500 ab', async () => {
    const { app, h } = await makeApp();
    for (const [url, payload] of [
      ['/api/login', { password: 12345678 }],
      ['/api/login', { password: ['a', 'b'] }],
      ['/api/password', { current: 12345678, next: 'neues-passwort' }],
    ] as const) {
      const r = await app.inject({ method: 'POST', url, headers: h, payload });
      expect([400, 401], url + ' ' + JSON.stringify(payload)).toContain(r.statusCode);
    }
  });
  it('lehnt kaputte Inhalte im Dokument mit 400 ab und bereinigt Links auch in Tabellen', async () => {
    const { app, h } = await makeApp();
    const put = (doc: unknown, baseRevision = 0) =>
      app.inject({
        method: 'PUT',
        url: '/api/days/2026-12-14',
        headers: h,
        payload: { format: DOC_FORMAT, baseRevision, doc },
      });
    expect((await put([{ id: 'a', type: 'paragraph', content: [null] }])).statusCode).toBe(400);
    expect((await put([{ id: 't', type: 'table', content: { type: 'tableContent', rows: 'x' } }])).statusCode).toBe(
      400,
    );
    const link = { type: 'link', href: 'javascript:alert(1)', content: [{ type: 'text', text: 'klick', styles: {} }] };
    const table = {
      id: 't',
      type: 'table',
      content: { type: 'tableContent', rows: [{ cells: [{ type: 'tableCell', content: [link], props: {} }] }] },
    };
    expect((await put([table])).statusCode).toBe(200);
    const day = (await app.inject({ method: 'GET', url: '/api/days/2026-12-14', headers: h })).json();
    expect(JSON.stringify(day.doc)).not.toContain('javascript:');
  });
});
