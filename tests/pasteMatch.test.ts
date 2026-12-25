import { Schema } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import { blocksWithin, renamedIds, withCopiedIds } from '../web/src/editor/pasteMatch.ts';

// the shape of a BlockNote document, reduced to what the matching reads
const schema = new Schema({
  nodes: {
    doc: { content: 'blockGroup' },
    blockGroup: { content: 'blockContainer+' },
    blockContainer: { content: 'paragraph blockGroup?', attrs: { id: { default: null } } },
    paragraph: { content: 'text*' },
    text: {},
  },
});
const block = (id: string, text: string, ...children: ReturnType<typeof schema.node>[]) =>
  schema.node('blockContainer', { id }, [
    schema.node('paragraph', null, text ? [schema.text(text)] : []),
    ...(children.length ? [schema.node('blockGroup', null, children)] : []),
  ]);
const e = (id: string | null, text: string) => ({ id, sig: `paragraph:${text}` });

describe('eingefügte Blöcke wiederfinden', () => {
  it('der Block, unter den eingefügt wird, zählt nicht mit, auch wenn er gleich heißt', () => {
    // pasted "Gleich" and its question below an existing block "Gleich"
    const doc = schema.node('doc', null, [
      schema.node('blockGroup', null, [block('alt', 'Gleich', block('n1', 'Gleich'), block('n2', 'Frage?'))]),
    ]);
    let from = 0;
    let to = 0;
    doc.descendants((n, pos) => {
      if (n.attrs.id === 'n1') from = pos;
      if (n.attrs.id === 'n2') to = pos + n.nodeSize;
    });
    const now = blocksWithin(doc, from, to);
    expect(now.map((b) => b.id)).toEqual(['n1', 'n2']);
    const renamed = renamedIds([e('a', 'Gleich'), e('q', 'Frage?')], now);
    expect([...renamed]).toEqual([
      ['a', 'n1'],
      ['q', 'n2'],
    ]);
  });
  it('passt das Eingefügte an mehr als eine Stelle, bleibt jeder Bezug, wie er war', () => {
    expect(renamedIds([e('a', 'X'), e('b', 'X')], [e('n', 'X')]).size).toBe(0);
    expect(renamedIds([e('a', 'X')], []).size).toBe(0);
  });
  it('ein am Rand verschmolzener Block fehlt, der Rest wird nach Position zugeordnet', () => {
    const renamed = renamedIds([e('a', 'Anfang'), e('b', 'Mitte'), e('c', 'Ende')], [e('n', 'Mitte')]);
    expect([...renamed]).toEqual([['b', 'n']]);
  });
  it('Kennungen aus dem Kopieren nur, wenn genau das eingefügt wird, was kopiert wurde', () => {
    const copied = [e('a', 'Eins'), e('b', 'Zwei')];
    expect(withCopiedIds(copied, [e(null, 'Eins'), e(null, 'Zwei')]).map((b) => b.id)).toEqual(['a', 'b']);
    // something else from the clipboard, even if one block looks the same
    expect(withCopiedIds(copied, [e(null, 'Eins'), e(null, 'Anders')]).map((b) => b.id)).toEqual([null, null]);
    expect(withCopiedIds(copied, [e(null, 'Eins')]).map((b) => b.id)).toEqual([null]);
  });
});
