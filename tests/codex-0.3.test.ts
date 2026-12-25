// Regressions for the findings of the independent review of 0.3.0.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { runBackups } from '../server/backup.ts';
import { getSetting } from '../server/db.ts';
import { filesDir } from '../server/files.ts';
import { DOC_FORMAT } from '../shared/document.ts';
import { toMarkdown } from '../shared/markdown.ts';
import { callout, code, heading, image, makeApp, para } from './helpers.ts';

const freshDir = () => mkdtempSync(join(tmpdir(), 'lernpilot-ziel-'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const pngName = createHash('sha256').update(PNG).digest('hex') + '.png';
const link = (id: string, text: string, href: string) => ({
  id,
  type: 'paragraph',
  props: {},
  content: [{ type: 'link', href, content: [{ type: 'text', text, styles: {} }] }],
  children: [],
});

describe('Sicherungsziele: Pfade und Ordnerinhalt', () => {
  it('lehnt Ordner innerhalb der Daten ab, auch mit „..“ im Namen und über eine Verknüpfung', async () => {
    const { app, h, home } = await makeApp();
    const add = (path: string) =>
      app.inject({ method: 'POST', url: '/api/backups/targets', headers: h, payload: { path } });
    const dotted = join(home, '..ablage');
    mkdirSync(dotted);
    expect((await add(dotted)).statusCode).toBe(400);
    const junction = join(freshDir(), 'verweis');
    symlinkSync(home, junction, 'junction');
    expect((await add(junction)).statusCode).toBe(400);
  });

  it('nimmt nur einen leeren Ordner oder eine vorhandene Tagstep-Sicherung', async () => {
    const { app, h } = await makeApp();
    const add = (path: string) =>
      app.inject({ method: 'POST', url: '/api/backups/targets', headers: h, payload: { path } });
    const foreign = freshDir();
    writeFileSync(join(foreign, 'steuer.pdf'), 'fremd');
    const r = await add(foreign);
    expect(r.statusCode).toBe(400);
    expect(r.body).toContain('enthält schon andere Dateien');
    expect(readdirSync(foreign)).toEqual(['steuer.pdf']);

    const target = freshDir();
    expect((await add(target)).statusCode).toBe(200);
    await app.inject({ method: 'POST', url: '/api/backups/targets/remove', headers: h, payload: { path: target } });
    expect((await add(target)).statusCode).toBe(200); // an existing backup may be chosen again
  });

  it('erlaubt auch das Entfernen nur direkt am Server-PC', async () => {
    const target = freshDir();
    const { app, h, cfg } = await makeApp({ backupTargets: [target] });
    const r = await app.inject({
      method: 'POST',
      url: '/api/backups/targets/remove',
      headers: { ...h, 'x-forwarded-for': '100.64.0.2' },
      payload: { path: target },
    });
    expect(r.statusCode).toBe(403);
    expect(cfg.backupTargets).toEqual([target]);
  });
});

describe('Sicherung: Prüfsummen und Auslöser', () => {
  it('ersetzt bei „Jetzt sichern“ eine beschädigte Datei gleicher Größe im Ziel', async () => {
    const target = freshDir();
    const { db, home } = await makeApp();
    writeFileSync(join(filesDir(home), pngName), PNG);
    expect((await runBackups(db, home, [target], { retryDelayMs: 0 }))?.every((r) => r.ok)).toBe(true);
    const copy = join(target, 'files', pngName);
    writeFileSync(copy, Buffer.alloc(PNG.length, 0x41));
    await runBackups(db, home, [target], { force: true, retryDelayMs: 0 });
    expect(readFileSync(copy).equals(PNG)).toBe(true);
  });

  it('sichert erneut, wenn sich nur eine Bewertung geändert hat', async () => {
    const { app, h, db, home } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [callout('q', 'frage', 'Was?', {}, [para('a', 'Das.')])] },
    });
    await runBackups(db, home, []);
    expect(await runBackups(db, home, [])).toBeNull();
    await app.inject({ method: 'POST', url: '/api/review/q', headers: h, payload: { rating: 'nicht' } });
    expect(await runBackups(db, home, [])).not.toBeNull();
  });

  it('räumt Bewertungen gelöschter Karten beim nächsten Bewerten weg', async () => {
    const { app, h, db } = await makeApp();
    const put = (doc: unknown[], baseRevision: number) =>
      app.inject({
        method: 'PUT',
        url: '/api/days/2026-12-14',
        headers: h,
        payload: { format: DOC_FORMAT, baseRevision, doc },
      });
    const card = (id: string) => callout(id, 'frage', 'Frage ' + id, {}, [para(id + 'a', 'Antwort')]);
    const r1 = (await put([card('q1'), card('q2')], 0)).json();
    await app.inject({ method: 'POST', url: '/api/review/q1', headers: h, payload: { rating: 'nicht' } });
    await put([card('q2')], r1.revision);
    await app.inject({ method: 'POST', url: '/api/review/q2', headers: h, payload: { rating: 'gewusst' } });
    expect(Object.keys(JSON.parse(getSetting(db, 'review_ratings') ?? '{}'))).toEqual(['q2']);
  });
});

describe('Zeitraum- und Filterparameter', () => {
  it('lehnt doppelte Angaben mit 400 ab, statt still alles zu liefern', async () => {
    const { app, h } = await makeApp();
    for (const url of [
      '/api/export.zip?von=2026-12-14&von=2026-12-15&bis=2026-12-18',
      '/api/days?von=2026-12-14&bis=2026-12-15&bis=2026-12-18',
      '/api/review?art=frage&art=merksatz',
      '/api/review?thema=css&thema=html',
    ]) {
      expect((await app.inject({ method: 'GET', url, headers: h })).statusCode, url).toBe(400);
    }
  });
});

describe('Export: vollständig', () => {
  it('nimmt auch Dateien mit, auf die nur ein Link im Text zeigt', async () => {
    const { app, h } = await makeApp();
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
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [link('l', 'Skizze', '/files/' + pngName)] },
    });
    const zip = await app.inject({ method: 'GET', url: '/api/export.zip?von=2026-12-14&bis=2026-12-14', headers: h });
    const files = unzipSync(new Uint8Array(zip.rawPayload));
    expect(Object.keys(files)).toContain('bilder/' + pngName);
    const md = new TextDecoder().decode(files['tage/2026/KW51/2026-12-14.md']);
    expect(md).toContain('[Skizze](../../../bilder/' + pngName + ')');
  });
});

describe('Markdown: nichts geht verloren', () => {
  it('behält Leerzeilen im Code und alles unter einer Frage, Bilder und tiefere Ebenen eingeschlossen', () => {
    const md = toMarkdown(
      [
        heading('h', 'Tag'),
        code('c', 'a {\n\n\n  color: red;\n}'),
        callout('q', 'frage', 'Wie?', { status: 'geklaert' }, [
          para('a', 'So.'),
          image('i', '/files/x.png', 'Skizze'),
          { ...para('b', 'Ebene 1'), children: [para('b2', 'Ebene 2')] },
        ]),
        para('e1', ''),
        para('e2', ''),
        para('e3', ''),
        para('z', 'Ende'),
      ] as never,
      (u) => u.replace('/files/', 'bilder/'),
    );
    expect(md).toContain('```css\na {\n\n\n  color: red;\n}\n```');
    expect(md).toContain('> **Frage (geklärt):** Wie?\n> So.\n>\n> ![Skizze](bilder/x.png)\n>\n> Ebene 1\n>   Ebene 2');
    expect(md).not.toMatch(/\n\n\n+Ende/);
  });
});
