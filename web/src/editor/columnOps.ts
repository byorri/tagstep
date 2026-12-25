// Columns as changes to the document JSON (ADR 0005): each function says which blocks to remove and which
// top-level block to replace with what. The editor applies that in one transaction, so every block keeps its id
// and Strg+Z takes the whole change back. Pure code, tested without a browser (tests/columnOps.test.ts).
import { type Block, MAX_COLUMNS } from '../../../shared/document.ts';

export type ColumnChange = {
  /** blocks taken out elsewhere in the document before the replacement (a block dragged from far away) */
  remove: string[];
  /** a top-level block and what takes its place */
  replace: string;
  with: Block[];
  /** the block to put the cursor in afterwards */
  focus?: string;
};

type NewId = () => string;

const paragraph = (id: string): Block => ({ id, type: 'paragraph', props: {}, content: [], children: [] });
const column = (id: string, children: Block[], width = 1): Block => ({
  id,
  type: 'column',
  props: { width },
  children,
});
const columnList = (id: string, columns: Block[]): Block => ({ id, type: 'columnList', props: {}, children: columns });

/** the chain of blocks from the top level down to `id`, or null */
export function pathTo(doc: Block[], id: string): Block[] | null {
  for (const b of doc) {
    if (b.id === id) return [b];
    const inner = b.children?.length ? pathTo(b.children, id) : null;
    if (inner) return [b, ...inner];
  }
  return null;
}

/** The column list and column a block stands in (also deeper, in a list inside a column), or null. */
export function columnOf(doc: Block[], id: string): { list: Block; column: Block; item: Block } | null {
  const path = pathTo(doc, id);
  if (!path) return null;
  for (let i = path.length - 2; i >= 1; i--) {
    if (path[i].type === 'column' && path[i - 1].type === 'columnList')
      return { list: path[i - 1], column: path[i], item: path[i + 1] };
  }
  return null;
}

/** Without the given blocks (and their children), wherever they are. */
function without(blocks: Block[], ids: Set<string>): Block[] {
  return blocks
    .filter((b) => !ids.has(b.id))
    .map((b) => (b.children?.length ? { ...b, children: without(b.children, ids) } : b));
}

/** Empty columns go; a list left with one column gives its blocks back in place. */
function tidy(blocks: Block[]): Block[] {
  return blocks.flatMap((b) => {
    if (b.type !== 'columnList') return [b.children?.length ? { ...b, children: tidy(b.children) } : b];
    const columns = (b.children ?? [])
      .map((c) => ({ ...c, children: tidy(c.children ?? []) }))
      .filter((c) => c.children.length);
    if (columns.length >= 2) return [{ ...b, children: columns }];
    return columns.flatMap((c) => c.children);
  });
}

/** `blocks` with the block `id` (at any depth) replaced by `next`. */
function swap(blocks: Block[], id: string, next: (b: Block) => Block[]): Block[] {
  return blocks.flatMap((b) => {
    if (b.id === id) return next(b);
    return b.children?.length ? [{ ...b, children: swap(b.children, id, next) }] : [b];
  });
}

const topOf = (doc: Block[], id: string) => pathTo(doc, id)?.[0];

/** Columns inside a new column would be columns in columns, which the editor does not open. */
const holdsColumns = (b: Block): boolean => b.type === 'columnList' || (b.children ?? []).some(holdsColumns);

/**
 * Columns where the cursor is. Outside columns, the block becomes the left column and an empty one opens on
 * the right; inside columns, one more column opens to the right of the current one (at most MAX_COLUMNS).
 */
export function addColumn(doc: Block[], id: string, newId: NewId): ColumnChange | null {
  const at = columnOf(doc, id);
  const focus = newId();
  if (!at) {
    const top = topOf(doc, id);
    if (!top || holdsColumns(top)) return null;
    return {
      remove: [],
      replace: top.id,
      with: [columnList(newId(), [column(newId(), [top]), column(newId(), [paragraph(focus)])])],
      focus,
    };
  }
  const columns = at.list.children ?? [];
  if (columns.length >= MAX_COLUMNS) return null;
  const i = columns.findIndex((c) => c.id === at.column.id);
  const next = [...columns.slice(0, i + 1), column(newId(), [paragraph(focus)]), ...columns.slice(i + 1)];
  return regionChange(doc, at.list.id, () => [{ ...at.list, children: next }], focus);
}

/** All columns of the list `id` stands in become blocks one below the other again, left column first. */
export function dissolve(doc: Block[], id: string): ColumnChange | null {
  const at = columnOf(doc, id);
  if (!at) return null;
  return regionChange(doc, at.list.id, (list) => (list.children ?? []).flatMap((c) => c.children ?? []), id);
}

/** The block (with what is indented below it) leaves the columns and stands right below them. */
export function takeOut(doc: Block[], id: string): ColumnChange | null {
  const at = columnOf(doc, id);
  if (!at) return null;
  return regionChange(doc, at.list.id, (list) => [...tidy(without([list], new Set([at.item.id]))), at.item], id);
}

/**
 * Puts the blocks `moving` (in document order) beside `target`: as a new column left or right of the target's
 * column if it stands in columns (null when they are full), otherwise into a new pair of columns with the
 * target's top-level block.
 */
export function placeBeside(
  doc: Block[],
  moving: string[],
  target: string,
  side: 'left' | 'right',
  newId: NewId,
): ColumnChange | null {
  const targetPath = pathTo(doc, target);
  if (!targetPath || moving.length === 0 || targetPath.some((b) => moving.includes(b.id))) return null;
  const region = targetPath[0];
  const contains = (outer: Block, id: string) => !!pathTo([outer], id);
  const inRegion = new Set(moving.filter((m) => contains(region, m)));
  const elsewhere = moving.filter((m) => !inRegion.has(m));
  const found = moving.map((m) => pathTo(doc, m)?.at(-1)).filter((b): b is Block => !!b);
  // a moving block inside another moving block travels with it
  const blocks = found.filter((b) => !found.some((o) => o.id !== b.id && contains(o, b.id)));
  if (!blocks.length || blocks.some(holdsColumns)) return null;
  const rest = tidy(without([region], inRegion));
  const at = columnOf(rest, target);
  let next: Block[];
  if (at) {
    if ((at.list.children?.length ?? 0) >= MAX_COLUMNS) return null;
    const added = column(newId(), blocks);
    next = swap(rest, at.column.id, (c) => (side === 'left' ? [added, c] : [c, added]));
  } else {
    // taking the moving blocks out may have dissolved the target's columns: pair with the block now holding it
    const unit = rest.find((b) => contains(b, target));
    if (!unit || holdsColumns(unit)) return null;
    const mine = column(newId(), blocks);
    const theirs = column(newId(), [unit]);
    next = swap(rest, unit.id, () => [columnList(newId(), side === 'left' ? [mine, theirs] : [theirs, mine])]);
  }
  // only the outermost blocks: BlockNote removes the children with them
  const remove = blocks.map((b) => b.id).filter((b) => elsewhere.includes(b));
  return { remove, replace: region.id, with: next, focus: blocks[0].id };
}

/** Replaces the block `id` inside its top-level block and tidies the result. */
function regionChange(doc: Block[], id: string, next: (b: Block) => Block[], focus?: string): ColumnChange | null {
  const top = topOf(doc, id);
  if (!top) return null;
  return { remove: [], replace: top.id, with: tidy(swap([top], id, next)), focus };
}

/**
 * The keyboard way to place a block beside another (block menu): beside the block above it, or as one more
 * column when the columns stand above it. Only for a block at the top level or directly in a column.
 */
export function besideAbove(doc: Block[], id: string, newId: NewId): ColumnChange | null {
  const at = columnOf(doc, id);
  const siblings = at ? (at.column.children ?? []) : doc;
  const i = siblings.findIndex((b) => b.id === id);
  if (i < 1) return null;
  const above = siblings[i - 1];
  const target = above.type === 'columnList' ? above.children?.at(-1)?.children?.[0]?.id : above.id;
  return target ? placeBeside(doc, [id], target, 'right', newId) : null;
}

export type ColumnAction = 'beside' | 'takeOut' | 'dissolve';

/** What each column action would change for the block `id`; null where it does nothing (block and slash menu). */
export function columnActions(doc: Block[], id: string, newId: NewId): Record<ColumnAction, ColumnChange | null> {
  const at = columnOf(doc, id);
  return {
    beside: besideAbove(doc, id, newId),
    takeOut: at?.item.id === id ? takeOut(doc, id) : null,
    dissolve: at ? dissolve(doc, id) : null,
  };
}
