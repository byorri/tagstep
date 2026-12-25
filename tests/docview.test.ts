import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Blocks } from '../web/src/components/DocView.tsx';
import { code, image, para } from './helpers.ts';

const preview = (id: string, children: unknown[] = []) => ({
  id,
  type: 'codePreview',
  props: { height: 240 },
  content: undefined,
  children,
});
const html = (doc: unknown[]) => renderToStaticMarkup(createElement(Blocks, { doc: doc as never }));

describe('Druckansicht (DocView)', () => {
  it('zeigt eingerückte Notizen unter einer Vorschau, mit und ohne Code im Abschnitt (0.6)', () => {
    const under = [para('n', 'Notiz unter der Vorschau')];
    expect(html([preview('p', under)])).toContain('Notiz unter der Vorschau');
    const out = html([code('c', '.x { color: red }'), preview('p', under)]);
    expect(out).toContain('Live-Vorschau (ohne JavaScript)');
    expect(out).toContain('Notiz unter der Vorschau');
  });
  it('zeigt eingerückte Notizen unter Codeblock und Bild', () => {
    const c = { ...code('c', 'let a = 1;', 'javascript'), children: [para('n1', 'unter dem Code')] };
    const i = { ...image('i', '/files/a.png', 'Bild'), children: [para('n2', 'unter dem Bild')] };
    const out = html([c, i]);
    expect(out).toContain('unter dem Code');
    expect(out).toContain('unter dem Bild');
  });
});
