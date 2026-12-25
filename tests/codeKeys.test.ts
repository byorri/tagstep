import { describe, expect, it } from 'vitest';
import { backspaceEdit, type CodeEdit, commentEdit, enterEdit, pairEdit, tabEdit } from '../web/src/editor/codeKeys.ts';

/** Applies an edit to `text` with the cursor marked as | and returns the result, again with |. */
function run(fn: typeof tabEdit, language: string, marked: string): string | null {
  const pos = marked.indexOf('|');
  const text = marked.replace('|', '');
  const e: CodeEdit | null = fn(language, text, pos);
  if (!e) return null;
  const out = text.slice(0, e.from) + e.text + text.slice(e.to);
  return out.slice(0, e.cursor) + '|' + out.slice(e.cursor);
}

describe('Emmet mit Tab im Codeblock', () => {
  it('erweitert HTML-Abkürzungen mit Einrückung und Cursor im ersten Feld', () => {
    expect(run(tabEdit, 'html', 'ul>li*2|')).toBe('<ul>\n  <li>|</li>\n  <li></li>\n</ul>');
    expect(run(tabEdit, 'html', '<main>\n  .karte|')).toBe('<main>\n  <div class="karte">|</div>');
    expect(run(tabEdit, 'html', '  section>h2+p|')).toBe('  <section>\n    <h2>|</h2>\n    <p></p>\n  </section>');
    expect(run(tabEdit, 'html', 'a|')).toBe('<a href="|"></a>');
    expect(run(tabEdit, 'html', '!|')).toContain('<html lang="de">');
  });

  it('lässt unbekannte Wörter, Text in Tags und andere Sprachen unverändert', () => {
    expect(run(tabEdit, 'html', 'hallo|')).toBeNull();
    expect(run(tabEdit, 'html', 'div>foo|')).toBeNull();
    expect(run(tabEdit, 'html', '<div class="a|')).toBeNull();
    expect(run(tabEdit, 'javascript', 'ul>li|')).toBeNull();
    expect(run(tabEdit, 'text', 'div|')).toBeNull();
  });

  it('erweitert CSS-Kürzel nur innerhalb einer Regel und nur bekannte Eigenschaften', () => {
    expect(run(tabEdit, 'css', '.a {\n  df|')).toBe('.a {\n  display: flex;|');
    expect(run(tabEdit, 'css', '.a {\n  m10|')).toBe('.a {\n  margin: 10px;|');
    expect(run(tabEdit, 'css', '.a {\n  c|')).toBe('.a {\n  color: |#000;');
    expect(run(tabEdit, 'css', '.a {\n  foo|')).toBeNull();
    expect(run(tabEdit, 'css', '.a {\n  display: f|')).toBeNull();
    expect(run(tabEdit, 'css', 'df|')).toBeNull(); // a selector, not a declaration
  });

  it('lässt sich nicht von Kommentaren, Strings, Tippfehlern oder langen Zeilen täuschen', () => {
    // a typo in the first declaration is no selector for the rest
    expect(run(tabEdit, 'css', '.a disply: flex; gap: 1rem|')).toBeNull();
    expect(run(tabEdit, 'css', '.a disply: flex gap: 1rem|')).toBeNull();
    // a brace in a comment or string opens or closes nothing
    expect(run(tabEdit, 'css', '/* { */\np|')).toBeNull();
    expect(run(tabEdit, 'css', '.a {\n  content: "}";\n  df|')).toBe('.a {\n  content: "}";\n  display: flex;|');
    expect(run(tabEdit, 'css', '.a {\n  /* df|')).toBeNull(); // inside an open comment
    // HTML comments and embedded script or style are no markup; after them it is again
    expect(run(tabEdit, 'html', '<script>\nconst x = div|')).toBeNull();
    expect(run(tabEdit, 'html', '<style>\n  p|')).toBeNull();
    expect(run(tabEdit, 'html', '<!--\ndiv|')).toBeNull();
    // what only looks like a tag inside script or a comment changes nothing
    expect(run(tabEdit, 'html', '<script>\nconst s = "<script";\ndiv|')).toBeNull();
    expect(run(tabEdit, 'html', '<script>\n// </scripture>\ndiv|')).toBeNull();
    expect(run(tabEdit, 'html', '<!-- <script> -->\np|')).toBe('<!-- <script> -->\n<p>|</p>');
    // quoted attribute values belong to their tag
    expect(run(tabEdit, 'html', '<script data-x="> </script>">\ndiv|')).toBeNull();
    expect(run(tabEdit, 'html', '<div title="<script>">\np|')).toBe('<div title="<script>">\n<p>|</p>');
    expect(run(tabEdit, 'html', '<STYLE media="x">a{}</style >\np|')).toBe('<STYLE media="x">a{}</style >\n<p>|</p>');
    expect(run(tabEdit, 'html', '<script src="a.js"></script>\n<!-- x -->\np|')).toBe(
      '<script src="a.js"></script>\n<!-- x -->\n<p>|</p>',
    );
    // SCSS and Less know // comments: a brace there opens nothing, and nothing in them expands
    expect(run(tabEdit, 'scss', '// {\ndf|')).toBeNull();
    expect(run(tabEdit, 'scss', '.a {\n  // df|')).toBeNull();
    expect(run(tabEdit, 'scss', '.a {\n  // }\n  df|')).toBe('.a {\n  // }\n  display: flex;|');
    expect(run(tabEdit, 'css', '.a {\n  background: url(//x.de/a.png);\n  df|')).toBe(
      '.a {\n  background: url(//x.de/a.png);\n  display: flex;|',
    );
    const long = `.a ${'x '.repeat(5000)}color: red|`;
    expect(run(tabEdit, 'css', long)).toBeNull();
  });

  it('macht aus „Selektor Eigenschaft: Wert“ eine Regel', () => {
    expect(run(tabEdit, 'css', '.klasse display: flex|')).toBe('.klasse {\n  display: flex;|\n}');
    expect(run(tabEdit, 'css', 'nav a:hover color:red; gap: 1rem|')).toBe(
      'nav a:hover {\n  color: red;\n  gap: 1rem;|\n}',
    );
    expect(run(tabEdit, 'css', '.a {\n  color: red;\n}\n.b margin: 0 auto|')).toBe(
      '.a {\n  color: red;\n}\n.b {\n  margin: 0 auto;|\n}',
    );
    expect(run(tabEdit, 'css', '.klasse|')).toBeNull();
    expect(run(tabEdit, 'css', 'nav a|')).toBeNull();
  });
});

describe('Enter im Codeblock', () => {
  it('behält die Einrückung und rückt nach öffnender Klammer oder Tag ein', () => {
    expect(run(enterEdit, 'css', '.a {\n  color: red;|')).toBe('.a {\n  color: red;\n  |');
    expect(run(enterEdit, 'css', '.a {|')).toBe('.a {\n  |');
    expect(run(enterEdit, 'css', '.a {|}')).toBe('.a {\n  |\n}');
    expect(run(enterEdit, 'javascript', '  if (x) {|}')).toBe('  if (x) {\n    |\n  }');
    expect(run(enterEdit, 'html', '<ul>|</ul>')).toBe('<ul>\n  |\n</ul>');
    expect(run(enterEdit, 'html', '  <div class="x">|')).toBe('  <div class="x">\n    |');
  });

  it('überlässt BlockNote den einfachen Zeilenumbruch', () => {
    expect(run(enterEdit, 'css', 'color: red;|')).toBeNull();
    expect(run(enterEdit, 'html', '<img src="a.png">|')).toBeNull();
    expect(run(enterEdit, 'html', '<br/>|')).toBeNull();
    expect(run(enterEdit, 'css', '  |')).toBeNull(); // an empty line: two Enter still leave the block
  });
});

/** Like run(), for the functions that take the typed key or a selection end. */
function apply(e: CodeEdit | null, text: string): string | null {
  if (!e) return null;
  const out = text.slice(0, e.from) + e.text + text.slice(e.to);
  return out.slice(0, e.cursor) + '|' + out.slice(e.cursor);
}
const at = (marked: string) => ({ text: marked.replace('|', ''), pos: marked.indexOf('|') });

describe('Klammern und Anführungszeichen im Codeblock', () => {
  const pair = (marked: string, key: string) => {
    const { text, pos } = at(marked);
    return apply(pairEdit(text, pos, key), text);
  };
  it('schließt Klammern und Anführungszeichen, wenn danach nichts steht', () => {
    expect(pair('a|', '(')).toBe('a(|)');
    expect(pair('.a |', '{')).toBe('.a {|}');
    expect(pair('x = |;', '[')).toBe('x = [|];');
    expect(pair('f(|)', '"')).toBe('f("|")');
    expect(pair('|', '`')).toBe('`|`');
  });
  it('springt über die schließende, statt sie zu verdoppeln', () => {
    expect(pair('f(|)', ')')).toBe('f()|');
    expect(pair('"a|"', '"')).toBe('"a"|');
  });
  it('springt nicht über ein Anführungszeichen hinter einem Backslash: \\" ist ein Zeichen im Text', () => {
    expect(pair('"\\|"', '"')).toBeNull();
    expect(pair("'a\\|'", "'")).toBeNull();
    // two backslashes are one escaped backslash: the quote after them closes the string
    expect(pair('"\\\\|"', '"')).toBe('"\\\\"|');
  });
  it('bleibt nach langen Backslash-Folgen schnell (Nachprüfung)', () => {
    const text = `${'\\'.repeat(40000)}x`;
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) pairEdit(text, text.length, '(');
    expect(performance.now() - t0).toBeLessThan(100);
  });
  it('lässt Apostrophe und Klammern vor Text in Ruhe', () => {
    expect(pair('don|', "'")).toBeNull();
    expect(pair('|wort', '(')).toBeNull();
    expect(pair('a|', ')')).toBeNull();
  });
  it('Backspace löscht ein leeres Paar ganz', () => {
    const { text, pos } = at('f(|)');
    expect(apply(backspaceEdit(text, pos), text)).toBe('f|');
    const b = at('f(x|)');
    expect(backspaceEdit(b.text, b.pos)).toBeNull();
  });
});

describe('Kommentare mit Strg+#', () => {
  const comment = (language: string, marked: string, to?: number) => {
    const { text, pos } = at(marked);
    return apply(commentEdit(language, text, pos, to ?? pos), text);
  };
  it('kommentiert die Zeile in der Sprache des Blocks aus und wieder ein', () => {
    expect(comment('javascript', '  let a| = 1;')).toBe('  // let a| = 1;');
    expect(comment('javascript', '  // let a| = 1;')).toBe('  let a| = 1;');
    expect(comment('css', 'color: red;|')).toBe('/* color: red;| */');
    expect(comment('css', '/* color: red;| */')).toBe('color: red;|');
    expect(comment('html', '<p>|Hallo</p>')).toBe('<!-- <p>|Hallo</p> -->');
    expect(comment('text', 'a|')).toBeNull();
  });
  it('nimmt alle markierten Zeilen auf einmal und lässt leere aus', () => {
    const text = 'a();\n\n  b();';
    const e = commentEdit('javascript', text, 0, text.length);
    expect(e && text.slice(0, e.from) + e.text + text.slice(e.to)).toBe('// a();\n\n//   b();');
  });
});
