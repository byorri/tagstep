import { describe, expect, it } from 'vitest';
import type { Block } from '../shared/document.ts';
import { composeDocument, sectionOf } from '../shared/playground.ts';
import { GUARD, guardHtmlScripts, guardLoops } from '../web/src/playground/loopGuard.ts';

const code = (id: string, language: string, text: string): Block => ({
  id,
  type: 'codeBlock',
  props: { language },
  content: [{ type: 'text', text, styles: {} }],
  children: [],
});
const heading = (id: string, text: string): Block => ({
  id,
  type: 'heading',
  props: { level: 2 },
  content: [{ type: 'text', text, styles: {} }],
  children: [],
});
const preview = (id: string): Block => ({ id, type: 'codePreview', props: { height: 320 }, children: [] });

describe('Abschnitt einer Vorschau', () => {
  const doc: Block[] = [
    code('vorher', 'css', 'p { color: red }'),
    heading('h1', '#css Flexbox'),
    code('html', 'html', '<div class="box">A</div>'),
    {
      id: 'cols',
      type: 'columnList',
      children: [
        { id: 'c1', type: 'column', props: { width: 1 }, children: [code('css', 'css', '.box { display: flex }')] },
        { id: 'c2', type: 'column', props: { width: 1 }, children: [preview('vorschau')] },
      ],
    },
    code('ts', 'typescript', 'let a: number'),
    code('js', 'javascript', 'console.log(1)'),
    heading('h2', 'Grid'),
    code('danach', 'css', '.grid {}'),
  ];
  it('nimmt HTML, CSS und JavaScript zwischen den Überschriften, auch aus Spalten', () => {
    const s = sectionOf(doc, 'vorschau');
    expect(s?.title).toBe('Flexbox');
    expect(s?.sources.map((x) => `${x.id}:${x.language}`)).toEqual(['html:html', 'css:css', 'js:javascript']);
  });
  it('vor der ersten Überschrift gehört alles bis dahin zum Abschnitt; unbekannte Blöcke ergeben nichts', () => {
    expect(sectionOf(doc, 'vorher')?.sources.map((x) => x.id)).toEqual(['vorher']);
    expect(sectionOf(doc, 'vorher')?.title).toBe('');
    expect(sectionOf(doc, 'fehlt')).toBeNull();
  });
});

describe('Dokument der Vorschau', () => {
  const sources = [
    { id: 'a', language: 'html' as const, code: '<p>Hallo</p>' },
    { id: 'b', language: 'css' as const, code: 'p { color: red } </style><script>alert(1)</script>' },
    { id: 'c', language: 'javascript' as const, code: 'const s = "</script>"; x();' },
  ];
  it('ohne JavaScript enthält es kein Skript, auch nicht aus dem CSS', () => {
    const doc = composeDocument(sources, { scripts: false, head: '<meta name="x">' });
    expect(doc).toContain('<p>Hallo</p>');
    // the CSS cannot end its <style> early: what follows stays text inside it
    expect(doc).toContain('p { color: red } <\\/style><script>alert(1)</script>\n</style>');
    expect(doc.match(/<\/style>/g)).toHaveLength(1);
    expect(doc).not.toContain('x();');
    expect(doc.indexOf('<meta name="x">')).toBeLessThan(doc.indexOf('<style>'));
  });
  it('mit JavaScript bleibt </script> im Code Text und die Zeilen zählen ab dem Code', () => {
    const doc = composeDocument(sources, { scripts: true });
    expect(doc.match(/<\/script>/g)).toHaveLength(2); // the one in the CSS text and the script's own
    expect(doc).toContain('<script>const s = "<\\/script>"; x();\n//# sourceURL=script.js');
  });
});

describe('Schutz vor Endlosschleifen', () => {
  it('setzt die Prüfung an den Anfang jedes Schleifenrumpfs, ohne Zeilen zu verschieben', () => {
    const src =
      'let i = 0;\nwhile (true) { i++ }\nfor (;;) i++;\ndo x(); while (a)\nlabel: for (const k of o) { if (k) break label }';
    const out = guardLoops(src);
    expect(out.split('\n')).toHaveLength(src.split('\n').length);
    expect(out).toContain(`while (true) {${GUARD}(2); i++ }`);
    expect(out).toContain(`for (;;) {${GUARD}(3);i++;}`);
    expect(out).toContain(`do {${GUARD}(4);x();} while (a)`);
    expect(out).toContain(`label: for (const k of o) {${GUARD}(5); if (k) break label }`);
  });
  it('lässt Schleifen in Strings und Kommentaren und unfertigen Code in Ruhe', () => {
    expect(guardLoops('const s = "while(1){}"; // for(;;){}')).toBe('const s = "while(1){}"; // for(;;){}');
    expect(guardLoops('for (;;')).toBe('for (;;');
  });
  it('schützt auch <script> im HTML, mit der Zeile im HTML; fremde Typen bleiben', () => {
    const html = '<p>a</p>\n<script>\nwhile (1) {}\n</script>\n<script type="text/template">while(1){}</script>';
    const out = guardHtmlScripts(html);
    expect(out).toContain(`while (1) {${GUARD}(3);}`);
    expect(out).toContain('<script type="text/template">while(1){}</script>');
  });
  it('erkennt jedes Skript, das der Browser ausführt, und lässt Text in Ruhe (Codex 0.6)', () => {
    for (const open of ['<script type="">', '<script data-src="x">', '<script data-x=">">', "<script type='MODULE'>"])
      expect(guardHtmlScripts(`${open}while(1){}</script>`), open).toContain(`while(1){${GUARD}(1);}`);
    for (const inert of [
      '<script src="a.js">while(1){}</script>',
      '<script type="text/plain">while(1){}</script>',
      '<textarea><script>while(1){}</script></textarea>',
      '<!-- <script>while(1){}</script> -->',
    ])
      expect(guardHtmlScripts(inert)).toBe(inert);
  });
  it('wie der Browser: das erste von doppelten Attributen gilt, Zeichenreferenzen im Typ, Unvollständiges (Nachprüfung)', () => {
    for (const open of ['<script type="text/javascript" type="text/plain">', '<script type="text&#47;javascript">'])
      expect(guardHtmlScripts(`${open}while(1){}</script>`), open).toContain(`while(1){${GUARD}(1);}`);
    for (const inert of [
      '<textarea><script>while(1){}</script>',
      '<!-- <script>while(1){}</script>',
      '<script>while(1){}',
    ])
      expect(guardHtmlScripts(inert)).toBe(inert);
  });
  it('bleibt auch mit Tausenden Schleifen schnell (linear)', () => {
    const t0 = performance.now();
    const out = guardLoops('for(;;){}\n'.repeat(20000));
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(out.split('\n')[19999]).toBe(`for(;;){${GUARD}(20000);}`);
  });
  it('bleibt auch bei bösartigem HTML schnell (linear)', () => {
    for (const piece of [
      '<textarea>',
      '<!--',
      '<script>',
      '<title>',
      '<script a="',
      "<script a='",
      '<script ',
      '<textarea a="',
    ]) {
      const t0 = performance.now();
      guardHtmlScripts(piece.repeat(32000));
      expect(performance.now() - t0, piece).toBeLessThan(200);
    }
  });
});

describe('Hinweise zu Fehlermeldungen', async () => {
  const { errorHint } = await import('../web/src/playground/errorHints.ts');
  it('erklärt die häufigsten Meldungen von Edge und Safari kurz auf Deutsch', () => {
    expect(errorHint('Uncaught ReferenceError: zahl is not defined')).toContain('„zahl“ ist nicht definiert');
    expect(errorHint("Can't find variable: zahl")).toContain('„zahl“');
    expect(errorHint("Uncaught TypeError: Cannot read properties of null (reading 'textContent')")).toContain(
      'querySelector',
    );
    expect(errorHint('Uncaught TypeError: btn.addEventListner is not a function')).toContain('„btn.addEventListner“');
    expect(errorHint('Uncaught SyntaxError: Unexpected end of input')).toContain('Syntaxfehler');
    expect(errorHint('Uncaught RangeError: Abgebrochen: Die Schleife in Zeile 3')).toBeNull();
  });
});
