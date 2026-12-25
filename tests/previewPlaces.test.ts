import { describe, expect, it } from 'vitest';
import type { Block } from '../shared/document.ts';
import { previewPlaces } from '../web/src/editor/previewPlaces.ts';

const block = (id: string, type: string, props: Record<string, unknown> = {}, children: Block[] = []): Block => ({
  id,
  type,
  props,
  children,
});
const code = (id: string, language = 'css') => ({ ...block(id, 'codeBlock', { language }), content: [] });
const p = (id: string) => ({ ...block(id, 'paragraph'), content: [] });
const heading = (id: string) => ({ ...block(id, 'heading', { level: 2 }), content: [] });
const preview = (id = 'v') => block(id, 'codePreview', { height: 320 });
const columns = (...cols: Block[][]) =>
  block(
    'l',
    'columnList',
    {},
    cols.map((c, i) => block(`c${i}`, 'column', { width: 1 }, c)),
  );
const newId = () => {
  let n = 0;
  return () => `n${++n}`;
};
const places = (doc: Block[], id: string) => previewPlaces(doc, id, newId());
/** the blocks of a change as text, [x | y] for columns */
const shape = (blocks: Block[] = []): string =>
  blocks
    .map((b) => (b.type === 'columnList' ? `[${(b.children ?? []).map((c) => shape(c.children)).join(' | ')}]` : b.id))
    .join(' ');

describe('Vorschau am Codeblock', () => {
  it('eine neue kommt unter die zusammenhängenden Codeblöcke, nicht dazwischen', () => {
    const doc = [heading('h'), code('html', 'html'), code('css'), code('js', 'javascript'), p('x'), code('later')];
    expect(places(doc, 'html')).toMatchObject({ existing: null, below: 'js' });
    expect(places(doc, 'later').below).toBe('later');
  });

  it('andere Sprachen und Überschriften beenden die Gruppe', () => {
    expect(places([code('css'), code('py', 'python'), code('html', 'html')], 'css').below).toBe('css');
    expect(places([code('css'), heading('h'), code('html', 'html')], 'css').below).toBe('css');
  });

  it('daneben heißt rechts neben genau diesem Block; er behält seine Kennung, entfernt wird nichts', () => {
    const { beside } = places([code('html', 'html'), code('css'), p('x')], 'css');
    expect(beside).toMatchObject({ replace: 'css', remove: [] });
    expect(shape(beside?.with)).toBe('[css | n1]');
    // no cursor change: writing goes on in the code
    expect(beside?.focus).toBeUndefined();
  });

  it('in Spalten: darunter bleibt in der Spalte, daneben wird eine weitere, bei vieren geht es nicht', () => {
    const three = [columns([code('html', 'html')], [code('css')], [p('x')])];
    expect(places(three, 'html').below).toBe('html');
    expect(shape(places(three, 'html').beside?.with)).toBe('[html | n1 | css | x]');
    const four = [columns([code('html', 'html')], [code('css')], [p('x')], [p('y')])];
    expect(places(four, 'css').beside).toBeNull();
  });

  it('eine vorhandene im Abschnitt wird gefunden und nur als Angebot verschoben', () => {
    const doc = [code('css'), p('x'), preview(), heading('h'), code('other')];
    const found = places(doc, 'css');
    expect(found.existing).toBe('v');
    expect(found.beside).toMatchObject({ remove: ['v'], replace: 'css' });
    expect(shape(found.beside?.with)).toBe('[css | v]');
    // the preview belongs to the section above the heading
    expect(places(doc, 'other').existing).toBeNull();
  });

  it('steht sie schon daneben, gibt es nichts zu verschieben', () => {
    expect(places([columns([code('css')], [preview()])], 'css')).toMatchObject({ existing: 'v', beside: null });
    // below the code in the same column it can still move beside it
    const same = places([columns([code('css'), preview()], [p('x')])], 'css');
    expect(shape(same.beside?.with)).toBe('[css | v | x]');
  });

  it('von mehreren gilt die nächste nach dem Code, sonst die letzte davor', () => {
    expect(places([preview('a'), code('css'), preview('b'), preview('c')], 'css').existing).toBe('b');
    expect(places([preview('a'), preview('b'), code('css')], 'css').existing).toBe('b');
  });
});
