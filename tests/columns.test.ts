// Columns are layout blocks (columnList > column > blocks, ADR 0005): the server keeps only that shape, and
// everything that reads a day reads their blocks in order, left column first.

import { describe, expect, it } from 'vitest';
import { validateDoc } from '../server/validation.ts';
import { DOC_FORMAT, documentTitles, indexDocument, withoutColumns } from '../shared/document.ts';
import { toMarkdown } from '../shared/markdown.ts';
import { makeApp } from './helpers.ts';

const p = (id: string, text: string, type = 'paragraph') => ({
  id,
  type,
  props: type === 'heading' ? { level: 2 } : {},
  content: [{ type: 'text', text, styles: {} }],
  children: [],
});
const col = (id: string, width: unknown, children: unknown[]) => ({ id, type: 'column', props: { width }, children });
const list = (...cols: unknown[]) => ({ id: 'cl', type: 'columnList', props: {}, children: cols });

describe('Spalten', () => {
  it('nimmt 2 bis 4 Spalten an, sonst nichts', () => {
    const ok = (doc: unknown[]) => expect(() => validateDoc(doc)).not.toThrow();
    const bad = (doc: unknown[]) => expect(() => validateDoc(doc)).toThrow('Ungültige Spalten');
    ok([list(col('a', 1, [p('x', 'links')]), col('b', 1, [p('y', 'rechts')]))]);
    ok([list(...['a', 'b', 'c', 'd'].map((i) => col(i, 0.5, [])))]);
    bad([col('a', 1, [])]);
    bad([list(col('a', 1, []))]);
    bad([list(...['a', 'b', 'c', 'd', 'e'].map((i) => col(i, 1, [])))]);
    bad([list(col('a', 1, []), p('y', 'kein Spaltenblock'))]);
    bad([list(col('a', 1, [list(col('c', 1, []), col('d', 1, []))]), col('b', 1, []))]);
    // deeper is what BlockNote allows (it only keeps columns out of a column itself): indenting a block that
    // holds columns under a block in a column must still save
    ok([list(col('a', 1, [{ ...p('x', 'x'), children: [list(col('c', 1, []), col('d', 1, []))] }]), col('b', 1, []))]);
    // a layout block holds no text of its own: the editor would drop it
    bad([{ ...list(col('a', 1, []), col('b', 1, [])), content: [{ type: 'text', text: 'weg', styles: {} }] }]);
    bad([list({ ...col('a', 1, []), content: [{ type: 'text', text: 'weg', styles: {} }] }, col('b', 1, []))]);
    bad([list(col('a', '1', []), col('b', 1, []))]);
    bad([list(col('a', 0, []), col('b', 1, []))]);
    bad([list(col('a', Number.NaN, []), col('b', 1, []))]);
  });

  it('Suche, Titel und Markdown lesen die Spalten der Reihe nach', () => {
    const doc = [
      p('o', 'davor'),
      list(col('a', 1.4, [p('h', 'Flexbox', 'heading'), p('x', 'links')]), col('b', 0.6, [p('y', 'rechts')])),
    ];
    expect(indexDocument(doc as never).entries.map((e) => e.text)).toEqual(['davor', 'Flexbox', 'links', 'rechts']);
    expect(toMarkdown(doc as never)).toBe('davor\n\n### Flexbox\n\nlinks\nrechts\n');
    expect(documentTitles(doc as never)).toEqual(['Flexbox']);
    // columns indented below a block (Tab) still give their headings
    const indented = [{ ...p('o', 'Aufgabe'), children: [doc[1]] }];
    expect(documentTitles(indented as never)).toEqual(['Flexbox']);
    expect(withoutColumns(doc as never).map((b) => b.id)).toEqual(['o', 'h', 'x', 'y']);
  });

  it('speichert einen Tag mit Spalten und weist eine 0.4-App ab', async () => {
    const { app, h } = await makeApp();
    const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/days/2026-12-14', headers: h, payload });
    const doc = [list(col('a', 1, [p('x', 'links')]), col('b', 1, [p('y', 'rechts')]))];
    expect((await put({ format: DOC_FORMAT, baseRevision: 0, doc })).statusCode).toBe(200);
    const old = await put({ format: 2, baseRevision: 1, doc: [p('x', 'links')] });
    expect(old.statusCode).toBe(426);
    const stored = (await app.inject({ url: '/api/days/2026-12-14', headers: h })).json();
    expect(stored.revision).toBe(1);
    expect(stored.doc[0].type).toBe('columnList');
    const search = (await app.inject({ url: '/api/search?q=rechts', headers: h })).json();
    expect(JSON.stringify(search)).toContain('2026-12-14');
  });
});
