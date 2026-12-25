// The ways back to 0.5, 0.4 and 0.3: a new data folder the older app can open, without losing a word.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { downgradeTo03, downgradeTo04, downgradeTo05 } from '../server/downgrade.ts';
import { DOC_FORMAT } from '../shared/document.ts';
import { callout, makeApp, para } from './helpers.ts';

const marks = JSON.stringify({
  aspect: 0.5,
  shapes: [
    {
      type: 'rect',
      color: '#d6362a',
      width: 0.004,
      pts: [
        [0.1, 0.1],
        [0.5, 0.5],
      ],
    },
    { type: 'text', color: '#1f6fd1', width: 0.004, pts: [[0.5, 0.5]], text: 'hier klicken' },
  ],
});

describe('Rückweg zu 0.3', () => {
  it('legt einen neuen Ordner an, Schema 1, Markierungen und Wiedervorlage als Text, Original unberührt', async () => {
    const { app, h, home, db } = await makeApp();
    const doc = [
      para('p', 'Text'),
      {
        id: 'i',
        type: 'image',
        props: { url: '/files/a.png', caption: 'Screenshot', annotations: marks },
        children: [],
      },
      callout('q', 'frage', 'Warum?', { wiedervorlage: '2026-12-17' }, [para('a', 'Darum.')]),
    ];
    const put = await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-16',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc },
    });
    expect(put.statusCode).toBe(200);
    db.close();
    const before = readFileSync(join(home, 'lernpilot.db'));
    writeFileSync(join(home, 'server.lock'), '999999999'); // a lock of a process that is gone does not block

    const target = `${home}-fuer-0.3`;
    const report = downgradeTo03(home + sep, target); // a trailing separator names the same folder

    expect(readFileSync(join(home, 'lernpilot.db')).equals(before)).toBe(true);
    expect(report.changes).toEqual([
      { date: '2026-12-16', block: 'i', was: '2 Markierungen („hier klicken“)' },
      { date: '2026-12-16', block: 'q', was: 'Wiedervorlage 2026-12-17' },
    ]);
    expect(existsSync(join(target, 'server.lock'))).toBe(false);
    expect(readFileSync(join(target, 'RUECKWEG-0.3.md'), 'utf8')).toContain('hier klicken');

    const out = new DatabaseSync(join(target, 'lernpilot.db'), { readOnly: true });
    expect((out.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(1);
    expect((out.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check).toBe('ok');
    expect((out.prepare('PRAGMA table_info(blocks)').all() as { name: string }[]).map((c) => c.name)).not.toContain(
      'due',
    );
    const day = out.prepare('SELECT revision, doc FROM days').get() as { revision: number; doc: string };
    const [, img, q] = JSON.parse(day.doc);
    // above every revision an open browser may still hold: its next save becomes a conflict copy
    expect(day.revision).toBeGreaterThan(1);
    expect(img.props.annotations).toBeUndefined();
    expect(img.props.caption).toBe('Screenshot [2 Markierungen aus 0.4: „hier klicken“]');
    expect(q.props.wiedervorlage).toBeUndefined();
    expect(q.content.map((c: { text: string }) => c.text).join('')).toBe('Warum? (nachfragen am 17.12.2026)');
    expect(q.children[0].content[0].text).toBe('Darum.');
    out.close();

    expect(() => downgradeTo03(home, target)).toThrow(/existiert schon/);
  });
});

describe('Rückweg zu 0.4', () => {
  it('stellt Spalten untereinander, in Tagen und Versionen, Original unberührt', async () => {
    const { app, h, home, db } = await makeApp();
    const col = (id: string, children: unknown[]) => ({ id, type: 'column', props: { width: 1 }, children });
    const withColumns = [
      para('o', 'davor'),
      {
        id: 'cl',
        type: 'columnList',
        props: {},
        children: [col('c1', [para('l', 'links')]), col('c2', [para('r', 'rechts')])],
      },
    ];
    const put = (baseRevision: number, doc: unknown[]) =>
      app.inject({
        method: 'PUT',
        url: '/api/days/2026-12-16',
        headers: h,
        payload: { format: DOC_FORMAT, baseRevision, doc },
      });
    expect((await put(0, withColumns)).statusCode).toBe(200);
    // a version with the columns as well
    db.prepare(
      "INSERT INTO revisions (date, revision, doc, meta, kind, created_at) VALUES ('2026-12-16', 1, ?, '{}', 'manual', '2026-12-16T08:00:00Z')",
    ).run(JSON.stringify(withColumns));
    db.close();
    const before = readFileSync(join(home, 'lernpilot.db'));

    const target = `${home}-fuer-0.4`;
    const report = downgradeTo04(home, target);
    expect(readFileSync(join(home, 'lernpilot.db')).equals(before)).toBe(true);
    expect(report.changes).toEqual([{ date: '2026-12-16', block: 'cl', was: '2 Spalten, jetzt untereinander' }]);
    expect(report.versions).toBe(1);
    const notes = readFileSync(join(target, 'RUECKWEG-0.4.md'), 'utf8');
    expect(notes).toContain('2 Spalten');
    expect(notes).toContain('1 Version des Tages 2026-12-16');

    const out = new DatabaseSync(join(target, 'lernpilot.db'), { readOnly: true });
    expect((out.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(2);
    const day = out.prepare('SELECT revision, doc FROM days').get() as { revision: number; doc: string };
    expect(JSON.parse(day.doc).map((b: { id: string }) => b.id)).toEqual(['o', 'l', 'r']);
    expect(day.revision).toBeGreaterThan(1);
    for (const v of out.prepare('SELECT doc FROM revisions').all() as { doc: string }[])
      expect(v.doc).not.toContain('column');
    const found = out.prepare("SELECT count(*) AS n FROM blocks WHERE text = 'rechts'").get() as { n: number };
    expect(found.n).toBe(1);
    out.close();
    // straight to 0.3 resolves the columns too
    const to03 = downgradeTo03(home, `${home}-fuer-0.3`);
    expect(to03.changes.map((c) => c.block)).toEqual(['cl']);
  });
});

describe('Rückweg zu 0.5', () => {
  it('entfernt Live-Vorschauen in Tagen und Versionen, der Code und eingerückte Blöcke bleiben', async () => {
    const { app, h, home, db } = await makeApp();
    const code = {
      id: 'k',
      type: 'codeBlock',
      props: { language: 'css' },
      content: [{ type: 'text', text: 'p { color: red }', styles: {} }],
      children: [],
    };
    const doc = [code, { id: 'v', type: 'codePreview', props: { height: 320 }, children: [para('n', 'Notiz')] }];
    const put = await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-16',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc },
    });
    expect(put.statusCode).toBe(200);
    db.prepare(
      "INSERT INTO revisions (date, revision, doc, meta, kind, created_at) VALUES ('2026-12-16', 1, ?, '{}', 'manual', '2026-12-16T08:00:00Z')",
    ).run(JSON.stringify(doc));
    db.close();
    const before = readFileSync(join(home, 'lernpilot.db'));

    const target = `${home}-fuer-0.5`;
    const report = downgradeTo05(home, target);
    expect(readFileSync(join(home, 'lernpilot.db')).equals(before)).toBe(true);
    expect(report.changes.map((c) => c.block)).toEqual(['v']);
    expect(report.versions).toBe(1);
    expect(readFileSync(join(target, 'RUECKWEG-0.5.md'), 'utf8')).toContain('Live-Vorschau');
    const out = new DatabaseSync(join(target, 'lernpilot.db'), { readOnly: true });
    const day = out.prepare('SELECT doc FROM days').get() as { doc: string };
    expect(JSON.parse(day.doc).map((b: { id: string }) => b.id)).toEqual(['k', 'n']);
    for (const v of out.prepare('SELECT doc FROM revisions').all() as { doc: string }[])
      expect(v.doc).not.toContain('codePreview');
    out.close();
    // the older ways back take the preview out as well
    expect(downgradeTo04(home, `${home}-fuer-0.4`).changes.map((c) => c.block)).toEqual(['v']);
  });
});
