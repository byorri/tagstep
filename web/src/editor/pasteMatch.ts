import type { Fragment, Node as PmNode } from '@tiptap/pm/model';

// Finding pasted blocks again (see pasteLinks.ts). Kind and text alone cannot prove that two blocks are the same,
// so a link moves only when the order of the whole paste leaves exactly one reading; otherwise it stays as it was.

export type Entry = { id: string | null; sig: string };
// a block by its kind and its own text (not that of nested blocks)
const entry = (n: PmNode): Entry => ({
  id: (n.attrs.id as string | null) ?? null,
  sig: `${n.firstChild?.type.name}:${n.firstChild?.textContent}`,
});

export function sliceBlocks(content: Fragment): Entry[] {
  const list: Entry[] = [];
  content.descendants((n) => {
    if (n.type.name === 'blockContainer') list.push(entry(n));
  });
  return list;
}

/** the blocks lying wholly inside [from, to], in document order: not the block a paste went into, nor its parents */
export function blocksWithin(doc: PmNode, from = 0, to = doc.content.size): Entry[] {
  const list: Entry[] = [];
  doc.nodesBetween(from, to, (n, pos) => {
    if (n.type.name === 'blockContainer' && pos >= from && pos + n.nodeSize <= to) list.push(entry(n));
  });
  return list;
}

/** The pasted blocks with the ids they had when copied, but only when the paste is exactly what was copied. */
export function withCopiedIds(copied: Entry[], pasted: Entry[]): Entry[] {
  const same = copied.length === pasted.length && pasted.every((e, i) => e.sig === copied[i].sig);
  return same ? pasted.map((e, i) => (e.id ? e : { ...e, id: copied[i].id })) : pasted;
}

/**
 * Old id to new id for the pasted blocks found in the document. A block that merged with the one the paste went
 * into is not among them, so `now` is a run of `old`; it must fit at exactly one place, or nothing is renamed.
 */
export function renamedIds(old: Entry[], now: Entry[]): Map<string, string> {
  const renamed = new Map<string, string>();
  const fits = (k: number) => now.every((e, i) => e.sig === old[k + i].sig);
  const places = Array.from({ length: Math.max(0, old.length - now.length + 1) }, (_, k) => k).filter(fits);
  if (!now.length || places.length !== 1) return renamed;
  now.forEach((e, i) => {
    const before = old[places[0] + i].id;
    if (before && e.id && before !== e.id) renamed.set(before, e.id);
  });
  return renamed;
}
