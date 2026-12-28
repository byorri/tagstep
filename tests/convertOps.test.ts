// "Umwandeln" (ADR 0021): what becomes of blocks and marked passages, and what is named before it would be lost.
import { describe, expect, it } from 'vitest';
import { type Block, type Inline, inlineText } from '../shared/document.ts';
import { type ConvertTo, cut, type Picked, type Plan, planConversion } from '../web/src/editor/convertOps.ts';

const t = (text: string, styles = {}): Inline => ({ type: 'text', text, styles });
const link = (href: string, text: string): Inline => ({ type: 'link', href, content: [t(text)] });
const b = (id: string, type: string, content: Inline[] | string, props = {}, children: Block[] = []): Block => ({
  id,
  type,
  props,
  content: typeof content === 'string' ? [t(content)] : content,
  children,
});
const p = (id: string, content: Inline[] | string, children: Block[] = []) => b(id, 'paragraph', content, {}, children);
const picture = (id: string): Block => ({ id, type: 'image', props: { url: '/files/a.png' }, children: [] });

const MERKSATZ: ConvertTo = { type: 'callout', props: { kind: 'merksatz' } };
const FRAGE: ConvertTo = { type: 'callout', props: { kind: 'frage' } };
const TEXT: ConvertTo = { type: 'paragraph' };
const HEADING: ConvertTo = { type: 'heading' };
const CODE: ConvertTo = { type: 'codeBlock' };
const TODAY = '2026-12-28';
const NEXT = '2026-12-29';

let n = 0;
const env = {
  newId: () => `neu${++n}`,
  language: 'css',
  languageName: (id: string) => id.toUpperCase(),
  today: TODAY,
  nextDue: NEXT,
};
const plan = (doc: Block[], picked: string[] | Picked, to: ConvertTo) => {
  n = 0;
  return planConversion(doc, Array.isArray(picked) ? { ids: picked } : picked, to, env);
};
/** the document after the plan, as the editor builds it: replacements first, then updates by id */
function applied(doc: Block[], made: Plan | null): Block[] {
  if (!made) return doc;
  let out = structuredClone(doc);
  const walk = (list: Block[], change: (list: Block[]) => Block[]): Block[] =>
    change(list).map((x) => ({ ...x, children: walk(x.children ?? [], change) }));
  for (const r of made.replace) {
    let done = false;
    out = walk(out, (list) => {
      const at = list.findIndex((x) => x.id === r.ids[0]);
      if (at < 0 || done) return list;
      done = true;
      return [...list.slice(0, at), ...r.with, ...list.slice(at).filter((x) => !r.ids.includes(x.id))];
    });
  }
  for (const u of made.update)
    out = walk(out, (list) =>
      list.map((x) =>
        x.id === u.id
          ? {
              ...x,
              type: u.type,
              content: u.content ?? x.content,
              props: x.type === u.type ? { ...x.props, ...u.props } : u.props,
            }
          : x,
      ),
    );
  return out;
}
const show = (doc: Block[], depth = 0): string[] =>
  doc.flatMap((x) => [
    `${'  '.repeat(depth)}${x.id} ${x.type === 'callout' ? x.props?.kind : x.type}: ${Array.isArray(x.content) ? inlineText(x.content).replaceAll('\n', '⏎') : '-'}`,
    ...show(x.children ?? [], depth + 1),
  ]);
const allIds = (doc: Block[]): string[] => doc.flatMap((x) => [x.id, ...allIds(x.children ?? [])]);

describe('Ganze Blöcke umwandeln', () => {
  it('ändert nur den Typ: Kennung, Text und Eingerücktes bleiben', () => {
    const doc = [p('a', 'davor'), p('b', [t('Ein '), t('Commit', { bold: true })], [p('k', 'eingerückt')])];
    const made = plan(doc, ['b'], MERKSATZ);
    expect(made).toMatchObject({ replace: [], losses: [], result: ['b'] });
    expect(made?.update).toEqual([{ id: 'b', type: 'callout', props: { kind: 'merksatz' }, content: undefined }]);
    expect(show(applied(doc, made))).toEqual([
      'a paragraph: davor',
      'b merksatz: Ein Commit',
      '  k paragraph: eingerückt',
    ]);
  });

  it('kennt alle zehn Ziele, und dasselbe noch einmal ist keine Änderung', () => {
    const kinds = ['frage', 'merksatz', 'fehler', 'tipp', 'erklaerung'].map((kind) => ({
      type: 'callout',
      props: { kind },
    }));
    const targets = [TEXT, HEADING, ...kinds, { type: 'bulletListItem' }, { type: 'numberedListItem' }, CODE];
    for (const from of targets)
      for (const to of targets) {
        const doc = [b('x', from.type, 'Satz', from.props ?? {})];
        const made = plan(doc, ['x'], to);
        if (from === to) expect(made).toBeNull();
        else expect(show(applied(doc, made))[0]).toMatch(/^x .+: Satz$/);
      }
    expect(plan([b('h', 'heading', 'Titel', { level: 3 })], ['h'], HEADING)).toBeNull();
    expect(
      plan([b('h', 'heading', 'Titel', { level: 3 })], ['h'], { ...HEADING, props: { level: 2 } })?.update[0].props,
    ).toEqual({
      level: 2,
    });
  });

  it('eine neue Frage bekommt den nächsten Unterrichtstag; ein Termin, der noch kommt, bleibt', () => {
    expect(plan([p('a', 'Warum?')], ['a'], FRAGE)?.update[0].props).toEqual({ kind: 'frage', wiedervorlage: NEXT });
    const once = (wiedervorlage: string) => [b('a', 'callout', 'Warum?', { kind: 'merksatz', wiedervorlage })];
    expect(plan(once('2027-01-12'), ['a'], FRAGE)?.update[0].props.wiedervorlage).toBe('2027-01-12');
    expect(plan(once('2026-12-01'), ['a'], FRAGE)?.update[0].props.wiedervorlage).toBe(NEXT);
  });

  it('mehrere: jeder für sich; Bild, Code und leere Zeilen bleiben, Spalten auch', () => {
    const columns: Block = {
      id: 'cl',
      type: 'columnList',
      children: [
        { id: 'c1', type: 'column', children: [p('l', 'links')] },
        { id: 'c2', type: 'column', children: [b('r', 'codeBlock', 'x{}', { language: 'css' })] },
      ],
    };
    const doc = [p('a', 'eins'), p('leer', ''), picture('i'), columns, b('h', 'heading', 'drei', { level: 2 })];
    const made = plan(doc, ['a', 'leer', 'i', 'l', 'r', 'h'], MERKSATZ);
    expect(made?.result).toEqual(['a', 'l', 'h']);
    expect(plan([picture('i')], ['i'], MERKSATZ)).toBeNull();
    // only blank lines are marked: then they are meant
    expect(plan([p('x', ''), p('y', '')], ['x', 'y'], MERKSATZ)?.result).toEqual(['x', 'y']);
  });
});

describe('Eine markierte Stelle herauslösen', () => {
  const doc = [
    p(
      'p',
      [
        t('Erster Satz. Zweiter '),
        t('Satz', { bold: true }),
        t(' mit '),
        link('https://a.de', 'Link'),
        t('. Dritter.'),
      ],
      [p('k', 'eingerückt')],
    ),
  ];
  const all = inlineText(doc[0].content as Inline[]);
  const mark = (words: string): Picked => ({
    ids: ['p'],
    part: { from: all.indexOf(words), to: all.indexOf(words) + words.length },
  });

  it('aus der Mitte, vom Anfang, vom Ende: der Rest bleibt, Eingerücktes steht unter dem letzten Teil', () => {
    expect(show(applied(doc, plan(doc, mark(' Zweiter Satz mit Link. '), MERKSATZ)))).toEqual([
      'p paragraph: Erster Satz.',
      'neu1 merksatz: Zweiter Satz mit Link.',
      'neu2 paragraph: Dritter.',
      '  k paragraph: eingerückt',
    ]);
    expect(show(applied(doc, plan(doc, mark('Erster Satz.'), HEADING)))).toEqual([
      'neu1 heading: Erster Satz.',
      'p paragraph: Zweiter Satz mit Link. Dritter.',
      '  k paragraph: eingerückt',
    ]);
    expect(show(applied(doc, plan(doc, mark('Dritter.'), MERKSATZ)))).toEqual([
      'p paragraph: Erster Satz. Zweiter Satz mit Link.',
      'neu1 merksatz: Dritter.',
      '  k paragraph: eingerückt',
    ]);
  });

  it('Fett und Links wandern mit, kein Zeichen geht verloren', () => {
    const parts = plan(doc, mark('Satz mit Li'), MERKSATZ)?.replace[0].with ?? [];
    expect(parts[1].content).toEqual([t('Satz', { bold: true }), t(' mit '), link('https://a.de', 'Li')]);
    expect(parts[2].content).toEqual([link('https://a.de', 'nk'), t('. Dritter.')]);
    expect(
      parts
        .map((x) => inlineText(x.content as Inline[]))
        .join(' ')
        .replace(/\s/g, ''),
    ).toBe(all.replace(/\s/g, ''));
    expect(cut(doc[0].content as Inline[], 0, all.length)).toEqual(doc[0].content);
  });

  it('alles markiert oder nur Leerraum: der ganze Block', () => {
    expect(plan(doc, { ids: ['p'], part: { from: 0, to: all.length } }, MERKSATZ)?.replace).toEqual([]);
    expect(plan(doc, { ids: ['p'], part: { from: 12, to: 13 } }, MERKSATZ)?.replace).toEqual([]);
  });

  it('Überschriften und Markierungen werden immer ganz umgewandelt', () => {
    const whole = [
      b('m', 'callout', 'Ein langer Satz', { kind: 'tipp' }),
      b('h', 'heading', 'Ein Titel', { level: 2 }),
    ];
    for (const id of ['m', 'h'])
      expect(plan(whole, { ids: [id], part: { from: 0, to: 3 } }, MERKSATZ)).toMatchObject({
        replace: [],
        result: [id],
      });
  });

  it('Listenpunkt: Farbe geht mit, die Zählung beginnt danach nicht von vorn bei der Startzahl', () => {
    const item = [
      b('n', 'numberedListItem', 'eins zwei drei', { start: 5, textColor: 'red', backgroundColor: 'yellow' }),
    ];
    const made = plan(item, { ids: ['n'], part: { from: 5, to: 9 } }, MERKSATZ);
    expect(made?.replace[0].with.map((x) => x.props)).toEqual([
      { start: 5, textColor: 'red', backgroundColor: 'yellow' },
      { textColor: 'red', kind: 'merksatz' },
      { textColor: 'red', backgroundColor: 'yellow' },
    ]);
    expect(made?.losses).toEqual(['Hintergrundfarbe des Blocks']);
  });
});

describe('In einen Codeblock', () => {
  it('behält Zeilenumbrüche und die Adresse eines Links, benennt Formatierungen', () => {
    const doc = [
      p('a', [t('git add .\n'), t('git commit', { bold: true }), t(' siehe '), link('https://git-scm.com', 'Doku')]),
    ];
    const made = plan(doc, ['a'], CODE);
    expect(made?.update[0]).toMatchObject({
      props: { language: 'css' },
      content: [t('git add .\ngit commit siehe Doku (https://git-scm.com)')],
    });
    expect(made?.losses).toEqual(['Fett']);
    expect(plan([p('a', [link('https://a.de', 'https://a.de')])], ['a'], CODE)?.update[0].content).toEqual([
      t('https://a.de'),
    ]);
  });

  it('fasst aufeinanderfolgende Zeilen zusammen, mit Leerzeilen und Einrückung; ein Bild trennt', () => {
    const doc = [
      p('a', 'ul {', [p('a1', 'color: red;'), p('a2', 'gap: 0;')]),
      p('leer', ''),
      p('b', '}'),
      picture('i'),
      p('c', 'li {}'),
      p('z', 'bleibt'),
    ];
    const made = plan(doc, ['a', 'a1', 'a2', 'leer', 'b', 'i', 'c'], CODE);
    const out = applied(doc, made);
    expect(show(out)).toEqual([
      'a codeBlock: ul {⏎  color: red;⏎  gap: 0;⏎⏎}',
      'i image: -',
      'c codeBlock: li {}',
      'z paragraph: bleibt',
    ]);
    expect(made?.result).toEqual(['a', 'c']);
  });

  it('nicht markiertes Eingerücktes bleibt unter dem Codeblock, und jede Kennung bleibt eindeutig', () => {
    const doc = [p('a', 'eins'), p('b', 'zwei', [p('b1', 'markiert'), p('b2', 'nicht markiert')]), p('c', 'drei')];
    const out = applied(doc, plan(doc, ['a', 'b', 'b1', 'c'], CODE));
    expect(show(out)).toEqual([
      'a codeBlock: eins⏎zwei',
      '  b1 codeBlock: markiert',
      '  b2 paragraph: nicht markiert',
      'c codeBlock: drei',
    ]);
    expect(new Set(allIds(out)).size).toBe(allIds(out).length);
  });

  it('eine Frage zu einer zusammengefassten Zeile zeigt danach auf den Codeblock', () => {
    const doc = [p('a', 'eins'), p('b', 'zwei'), b('q', 'callout', 'Warum?', { kind: 'frage', about: 'b' })];
    const made = plan(doc, ['a', 'b'], CODE);
    expect(made?.losses).toEqual([]);
    expect(applied(doc, made)[1].props).toMatchObject({ kind: 'frage', about: 'a' });
  });
});

describe('Was ein neuer Typ nicht aufnehmen kann', () => {
  const doc = [
    p('p', 'Git merkt sich jeden Stand'),
    b('q', 'callout', 'Warum?', { kind: 'frage', status: 'geklaert', wiedervorlage: '2027-01-12', about: 'p' }),
    b('neu', 'callout', 'Wozu?', { kind: 'frage', status: 'offen', wiedervorlage: NEXT }),
    b('e', 'callout', 'So geht es', { kind: 'erklaerung', source: 'Video 3.4' }),
  ];

  it('Termin, Status und Bezug einer Frage werden vorher genannt', () => {
    expect(plan(doc, ['q'], TEXT)?.losses).toEqual([
      'Termin zum Nachfragen am 12.01.2027',
      'Status „geklärt“',
      'Bezug auf „Git merkt sich jeden Stand“',
    ]);
    // the marker keeps them, so another kind of marker loses nothing
    expect(plan(doc, ['q'], MERKSATZ)?.losses).toEqual([]);
    // a slip of the hand: the date it got on its own comes back with the next question
    expect(plan(doc, ['neu'], TEXT)?.losses).toEqual([]);
  });

  it('die Quelle wird sichtbarer Text, auch im Code und ohne eigenen Text', () => {
    const made = plan(doc, ['e'], TEXT);
    expect(made).toMatchObject({ losses: [], sources: ['Video 3.4'] });
    expect(inlineText(made?.update[0].content)).toBe('So geht es (Quelle: Video 3.4)');
    expect(plan(doc, ['e'], CODE)?.update[0].content).toEqual([t('So geht es (Quelle: Video 3.4)')]);
    expect(plan(doc, ['e'], MERKSATZ)).toMatchObject({ sources: [], update: [{ content: undefined }] });
    const blank = [b('e', 'callout', [], { kind: 'erklaerung', source: 'MDN' })];
    expect(inlineText(plan(blank, ['e'], TEXT)?.update[0].content)).toBe('(Quelle: MDN)');
  });

  it('Farben, Ausrichtung, Haken, Startzahl und Sprache, jede Angabe nur einmal', () => {
    const look = { backgroundColor: 'yellow', textAlignment: 'center' };
    const many = [b('a', 'paragraph', 'eins', look), b('b', 'paragraph', 'zwei', { backgroundColor: 'red' })];
    expect(plan(many, ['a', 'b'], MERKSATZ)?.losses).toEqual([
      'Hintergrundfarbe des Blocks (2 Blöcke)',
      'Ausrichtung des Textes',
    ]);
    expect(plan(many, ['a', 'b'], HEADING)?.losses).toEqual([]);
    expect(plan([b('c', 'checkListItem', 'fertig', { checked: true })], ['c'], TEXT)?.losses).toEqual([
      'Haken der Checkliste',
    ]);
    expect(plan([b('n', 'numberedListItem', 'fünf', { start: 5 })], ['n'], TEXT)?.losses).toEqual(['Startzahl 5']);
    expect(plan([b('k', 'codeBlock', 'x', { language: 'python' })], ['k'], TEXT)?.losses).toEqual([
      'Sprache des Codeblocks (PYTHON)',
    ]);
    expect(plan([b('k', 'codeBlock', 'x', { language: 'css' })], ['k'], TEXT)?.losses).toEqual([]);
  });

  it('Lernkarten, die in einem Codeblock aufgehen, verlieren ihre Bewertung: auch das steht da', () => {
    const cards = [p('a', 'eins'), b('m', 'callout', 'zwei', { kind: 'merksatz' })];
    expect(plan(cards, ['a', 'm'], CODE)?.losses).toEqual(['Bewertung aus dem Wiederholen, falls vorhanden']);
  });
});
