// A question asked about a block ("Frage dazu") keeps the block's id: the link survives moving either one.
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { downgradeTo03 } from '../server/downgrade.ts';
import { nextLessonDay } from '../shared/calendar.ts';
import { aboutBlock, type Block, blockExcerpt, DOC_FORMAT } from '../shared/document.ts';
import { toMarkdown } from '../shared/markdown.ts';
import { callout, code, image, makeApp, para } from './helpers.ts';

const ask = (id: string, about: string, text = 'Warum?') => callout(id, 'frage', text, { about }) as Block;

describe('Bezug einer Frage', () => {
  it('findet den Block auch nach dem Verschieben, verschachtelt oder nicht', () => {
    const below = [para('p', 'flex-grow verteilt Platz'), ask('q', 'p')] as Block[];
    expect(aboutBlock(below, 'q')).toMatchObject({ block: { id: 'p' }, adjacent: true });
    const moved = [ask('q', 'p'), para('x', 'anderes'), para('p', 'flex-grow verteilt Platz')] as Block[];
    expect(aboutBlock(moved, 'q')).toMatchObject({ block: { id: 'p' }, adjacent: false });
    const nested = [{ ...para('l', 'Liste'), children: [para('p', 'innen')] }, ask('q', 'p')] as Block[];
    expect(aboutBlock(nested, 'q')).toMatchObject({ block: { id: 'p' }, adjacent: false });
    expect(aboutBlock([ask('q', 'weg')], 'q')).toBeNull();
    expect(aboutBlock([callout('q', 'frage', 'ohne') as Block], 'q')).toBeNull();
  });
  it('beschreibt Text, Code, Bild und Tabelle kurz', () => {
    expect(blockExcerpt(para('p', 'kurz') as Block)).toBe('kurz');
    expect(blockExcerpt(para('p', 'x'.repeat(200)) as Block)).toHaveLength(80);
    expect(blockExcerpt(code('c', '\n  display: grid;\n  gap: 1rem;') as Block)).toBe('Code: display: grid;');
    expect(blockExcerpt(image('i', '/files/a.png', 'DevTools') as Block)).toBe('Bild DevTools');
  });
  it('steht im Export nur, wenn die Frage nicht mehr darunter steht', () => {
    const below = toMarkdown([para('p', 'flex-grow'), ask('q', 'p')] as Block[]);
    expect(below).not.toContain('zu:');
    const moved = toMarkdown([ask('q', 'p'), para('p', 'flex-grow')] as Block[]);
    expect(moved).toContain('**Frage (offen, zu: „flex-grow“):** Warum?');
  });
});

describe('Unterrichtsfreie Tage', () => {
  it('überspringt als Urlaub, krank oder frei markierte Tage', () => {
    expect(nextLessonDay('2026-12-15', new Set(['2026-12-16', '2026-12-17']))).toBe('2026-12-18');
    expect(nextLessonDay('2026-12-17', new Set(['2026-12-18']))).toBe('2026-12-21'); // dann Wochenende
  });
  it('liefert markierte Tage ab heute, nicht Unterrichtstage und nicht vergangene', async () => {
    const { app, h } = await makeApp();
    const put = (date: string, status: string) =>
      app.inject({
        method: 'PUT',
        url: `/api/days/${date}`,
        headers: h,
        payload: { format: DOC_FORMAT, baseRevision: 0, doc: [], meta: { status } },
      });
    for (const [d, s] of [
      ['2099-03-02', 'urlaub'],
      ['2099-03-03', 'krank'],
      ['2099-03-04', 'unterricht'],
      ['2099-03-05', 'frei'],
      ['2020-01-06', 'urlaub'],
    ])
      expect((await put(d, s)).statusCode).toBe(200);
    const r = await app.inject({ method: 'GET', url: '/api/days-off', headers: h });
    expect(r.json()).toEqual({ dates: ['2099-03-02', '2099-03-03', '2099-03-05'] });
    expect((await app.inject({ method: 'GET', url: '/api/days-off' })).statusCode).toBe(401);
  });
});

describe('Bezug auf dem Server', () => {
  it('zeigt in der Fragenliste, worauf sich eine Frage bezieht, und verwirft ungültige Bezüge', async () => {
    const { app, h } = await makeApp();
    const r = await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-10',
      headers: h,
      payload: {
        format: DOC_FORMAT,
        baseRevision: 0,
        doc: [
          ask('q1', 'c'),
          para('x', 'Zwischentext'),
          code('c', 'grid-template-columns: repeat(3, 1fr);'),
          ask('q2', '<img src=x onerror=alert(1)>'),
        ],
      },
    });
    expect(r.statusCode).toBe(200);
    const list = (await app.inject({ method: 'GET', url: '/api/markers?kind=frage&status=offen', headers: h })).json();
    const byId = Object.fromEntries(list.items.map((i: { id: string; about?: string }) => [i.id, i.about]));
    expect(byId.q1).toBe('Code: grid-template-columns: repeat(3, 1fr);');
    expect(byId.q2).toBeUndefined();
    const day = (await app.inject({ method: 'GET', url: '/api/days/2026-12-10', headers: h })).json();
    expect(day.doc[3].props.about).toBe('');
  });
  it('der Rückweg zu 0.3 schreibt den Bezug einer verschobenen Frage als Text', async () => {
    const { app, h, home, db } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-16',
      headers: h,
      payload: {
        format: DOC_FORMAT,
        baseRevision: 0,
        doc: [para('p', 'Spezifität'), ask('q1', 'p', 'Darunter?'), ask('q2', 'p', 'Weiter oben?'), para('z', 'Ende')],
      },
    });
    db.close();
    const target = `${home}-fuer-0.3`;
    const report = downgradeTo03(home, target);
    expect(report.changes).toEqual([{ date: '2026-12-16', block: 'q2', was: 'Bezug auf „Spezifität“' }]);
    const out = new DatabaseSync(join(target, 'lernpilot.db'), { readOnly: true });
    const doc = JSON.parse((out.prepare('SELECT doc FROM days').get() as { doc: string }).doc) as Block[];
    out.close();
    expect(JSON.stringify(doc)).not.toContain('"about"');
    expect(doc[2].content).toEqual([
      { type: 'text', text: 'Weiter oben?', styles: {} },
      { type: 'text', text: ' (zu: „Spezifität“)', styles: {} },
    ]);
  });
});
