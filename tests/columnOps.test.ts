import { describe, expect, it } from 'vitest';
import type { Block } from '../shared/document.ts';
import { addColumn, besideAbove, columnOf, dissolve, placeBeside, takeOut } from '../web/src/editor/columnOps.ts';

const p = (id: string, children: Block[] = []): Block => ({ id, type: 'paragraph', props: {}, content: [], children });
const col = (id: string, children: Block[], width = 1): Block => ({ id, type: 'column', props: { width }, children });
const list = (id: string, ...cols: Block[]): Block => ({ id, type: 'columnList', props: {}, children: cols });
const ids = () => {
  let n = 0;
  return () => `n${++n}`;
};
/** the shape as text: a(b c) for a block with children, [x | y] for columns */
const shape = (blocks: Block[]): string =>
  blocks
    .map((b) =>
      b.type === 'columnList'
        ? `[${(b.children ?? []).map((c) => shape(c.children ?? [])).join(' | ')}]`
        : b.children?.length
          ? `${b.id}(${shape(b.children)})`
          : b.id,
    )
    .join(' ');
/** the document after a change, as the editor applies it */
const apply = (doc: Block[], change: ReturnType<typeof addColumn>): Block[] => {
  if (!change) throw new Error('no change');
  // like BlockNote: a block removed together with its parent is gone already and cannot be removed again
  const inside = (bs: Block[], id: string): boolean => bs.some((b) => b.id === id || inside(b.children ?? [], id));
  const removed = doc.flatMap(function all(b): Block[] {
    return change.remove.includes(b.id) ? [b] : (b.children ?? []).flatMap(all);
  });
  for (const id of change.remove)
    if (removed.some((r) => r.id !== id && inside(r.children ?? [], id))) throw new Error(`${id} is gone already`);
  const drop = (bs: Block[]): Block[] =>
    bs.filter((b) => !change.remove.includes(b.id)).map((b) => ({ ...b, children: drop(b.children ?? []) }));
  return drop(doc).flatMap((b) => (b.id === change.replace ? change.with : [b]));
};

describe('Spalten umbauen', () => {
  it('legt zwei Spalten an und dann eine dritte rechts neben der aktuellen', () => {
    const doc = [p('a'), p('b'), p('c')];
    const two = addColumn(doc, 'b', ids());
    const d1 = apply(doc, two);
    expect(shape(d1)).toBe('a [b | n1] c');
    expect(two?.focus).toBe('n1');
    const d2 = apply(
      d1,
      addColumn(d1, 'b', () => 'x'),
    );
    expect(shape(d2)).toBe('a [b | x | n1] c');
  });

  it('höchstens vier Spalten', () => {
    const doc = [list('l', col('1', [p('a')]), col('2', [p('b')]), col('3', [p('c')]), col('4', [p('d')]))];
    expect(addColumn(doc, 'a', ids())).toBeNull();
  });

  it('löst auf: links zuerst, eingerückte Blöcke bleiben dran', () => {
    const doc = [p('o'), list('l', col('1', [p('a', [p('a1')])]), col('2', [p('b')])), p('z')];
    expect(shape(apply(doc, dissolve(doc, 'a1')))).toBe('o a(a1) b z');
    expect(dissolve(doc, 'o')).toBeNull();
  });

  it('nimmt einen Block heraus; bleibt nur eine Spalte, wird sie aufgelöst', () => {
    const three = [list('l', col('1', [p('a')]), col('2', [p('b'), p('c')]), col('3', [p('d')]))];
    expect(shape(apply(three, takeOut(three, 'c')))).toBe('[a | b | d] c');
    const two = [list('l', col('1', [p('a')]), col('2', [p('b')]))];
    expect(shape(apply(two, takeOut(two, 'b')))).toBe('a b');
  });

  it('stellt einen Block neben einen anderen, auch von weit weg', () => {
    const doc = [p('a'), p('b'), p('c', [p('c1')])];
    expect(shape(apply(doc, placeBeside(doc, ['c'], 'a', 'right', ids())))).toBe('[a | c(c1)] b');
    expect(shape(apply(doc, placeBeside(doc, ['b'], 'a', 'left', ids())))).toBe('[b | a] c(c1)');
  });

  it('neben einen Block in Spalten: neue Spalte daneben, bei vier nicht mehr', () => {
    const doc = [list('l', col('1', [p('a')]), col('2', [p('b')])), p('x')];
    expect(shape(apply(doc, placeBeside(doc, ['x'], 'a', 'right', ids())))).toBe('[a | x | b]');
    const full = [list('l', col('1', [p('a')]), col('2', [p('b')]), col('3', [p('c')]), col('4', [p('d')])), p('x')];
    expect(placeBeside(full, ['x'], 'b', 'left', ids())).toBeNull();
  });

  it('innerhalb derselben Spalten: der Rest räumt sich auf', () => {
    // b leaves its column (now empty, removed), then stands left of a: still two columns
    const doc = [list('l', col('1', [p('a')]), col('2', [p('b')]))];
    expect(shape(apply(doc, placeBeside(doc, ['b'], 'a', 'left', ids())))).toBe('[b | a]');
  });

  it('nicht neben sich selbst oder in sich hinein', () => {
    const doc = [p('a', [p('a1')]), p('b')];
    expect(placeBeside(doc, ['a'], 'a', 'right', ids())).toBeNull();
    expect(placeBeside(doc, ['a'], 'a1', 'right', ids())).toBeNull();
    expect(placeBeside(doc, [], 'b', 'right', ids())).toBeNull();
    const withColumns = [list('l', col('1', [p('a')]), col('2', [p('b')])), p('x')];
    expect(placeBeside(withColumns, ['l'], 'x', 'right', ids())).toBeNull();
  });

  it('mehrere Blöcke wandern gemeinsam, ein Kind mit seinem Elternblock nur einmal', () => {
    const doc = [p('a'), p('b', [p('b1')]), p('c')];
    const change = placeBeside(doc, ['b', 'b1', 'c'], 'a', 'right', ids());
    expect(shape(apply(doc, change))).toBe('[a | b(b1) c]');
  });

  it('keine Spalten in Spalten, auch wenn Spalten eingerückt unter einem Block stehen', () => {
    const doc = [p('a', [list('l', col('c1', [p('x')]), col('c2', [p('y')]))]), p('m')];
    expect(addColumn(doc, 'a', ids())).toBeNull();
    expect(placeBeside(doc, ['m'], 'a', 'right', ids())).toBeNull();
    expect(besideAbove(doc, 'm', ids())).toBeNull();
    // the indented columns themselves still take one more
    expect(shape(apply(doc, addColumn(doc, 'x', ids())))).toBe('a([x | n1 | y]) m');
  });

  it('findet die Spalte auch tief in einer Liste', () => {
    const doc = [list('l', col('1', [p('a', [p('a1')])]), col('2', [p('b')]))];
    expect(columnOf(doc, 'a1')?.item.id).toBe('a');
    expect(columnOf(doc, 'x')).toBeNull();
  });

  it('per Menü neben den Block darüber, auch als weitere Spalte', () => {
    const doc = [p('a'), p('b'), list('l', col('1', [p('c')]), col('2', [p('d'), p('e')])), p('f')];
    expect(shape(apply(doc, besideAbove(doc, 'b', ids())))).toBe('[a | b] [c | d e] f');
    expect(shape(apply(doc, besideAbove(doc, 'f', ids())))).toBe('a b [c | d e | f]');
    expect(shape(apply(doc, besideAbove(doc, 'e', ids())))).toBe('a b [c | d | e] f');
    expect(besideAbove(doc, 'a', ids())).toBeNull();
    expect(besideAbove(doc, 'd', ids())).toBeNull();
  });
});
