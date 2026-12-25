// Columns (ADR 0005) with BlockNote's own layout blocks (core, MPL-2.0): a columnList holds 2 to 4 columns, each
// column holds ordinary blocks. A column's 'width' is its share of the row, drawn with CSS Grid; in a narrow
// editor the columns stack (editor.css). Changes to the arrangement are worked out in columnOps.ts.
import { type BlockNoteEditor, createBlockSpec } from '@blocknote/core';
import type { DropCursorOptions } from '@blocknote/core/extensions';
import type { Fragment } from '@tiptap/pm/model';
import type { Block } from '../../../shared/document.ts';
import { type ColumnChange, placeBeside } from './columnOps.ts';

const MIN_SHARE = 0.2; // of the two columns beside a handle, neither gets less than a fifth
const STEP = 0.05;

// block ids only need to be unique within a day; randomUUID is missing on plain http in the local network
export const newId = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

// biome-ignore lint/suspicious/noExplicitAny: these helpers serve the app's schema and the plain one in tests
type AnyEditor = BlockNoteEditor<any, any, any>;

/** One change, one undo step; the cursor goes where the change says, a change without `focus` leaves that to the caller. */
export function applyColumnChange(editor: AnyEditor, change: ColumnChange | null): boolean {
  if (!change) return false;
  editor.transact(() => {
    if (change.remove.length) editor.removeBlocks(change.remove);
    editor.replaceBlocks([change.replace], change.with as never);
  });
  if (!change.focus) return true;
  if (editor.getBlock(change.focus)) editor.setTextCursorPosition(change.focus, 'end');
  editor.focus();
  return true;
}

const widths = (b: { children?: { props?: { width?: unknown } }[] }) =>
  (b.children ?? []).map((c) => `minmax(0, ${Number(c.props?.width) || 1}fr)`).join(' ');

export const columnList = createBlockSpec(
  {
    type: 'columnList',
    propSchema: {},
    content: 'none',
    layoutOnly: true,
    children: { allow: ['column'], min: 2, dissolve: true },
  },
  {
    renderFrame: (block) => {
      const dom = document.createElement('div');
      dom.className = 'lp-columns';
      // the column shares are data of the blocks; the stylesheet reads them as one custom property
      dom.style.setProperty('--lp-columns', widths(block));
      return {
        dom,
        slot: dom,
        update: (next) => {
          dom.style.setProperty('--lp-columns', widths(next));
          return true;
        },
      };
    },
  },
)();

export const column = createBlockSpec(
  {
    type: 'column',
    propSchema: { width: { default: 1 } },
    content: 'none',
    layoutOnly: true,
    placeable: 'namedOnly',
    children: { exclude: ['columnList'] },
  },
  {
    renderFrame: (block, editor) => {
      const dom = document.createElement('div');
      dom.className = 'lp-column';
      const slot = document.createElement('div');
      slot.className = 'lp-column__body';
      // between this column and the next: drag (mouse, pen, touch) or arrow keys share the two widths anew
      const handle = document.createElement('div');
      handle.className = 'lp-column__handle';
      handle.contentEditable = 'false';
      handle.tabIndex = 0;
      handle.setAttribute('role', 'separator');
      handle.setAttribute('aria-orientation', 'vertical');
      handle.setAttribute('aria-label', 'Spaltenbreite, Pfeiltasten ändern, Pos1 macht gleich breit');
      handle.setAttribute('aria-valuemin', String(MIN_SHARE * 100));
      handle.setAttribute('aria-valuemax', String((1 - MIN_SHARE) * 100));
      dom.append(slot, handle);

      let id = block.id as string;
      const pair = () => {
        const list = editor.getParentBlock(id)?.children ?? [];
        const i = list.findIndex((c) => c.id === id);
        return i >= 0 && i < list.length - 1 ? { a: list[i], b: list[i + 1] } : null;
      };
      const share = (v: unknown) => Number(v) || 1;
      const leftShare = (p: NonNullable<ReturnType<typeof pair>>) =>
        share(p.a.props.width) / (share(p.a.props.width) + share(p.b.props.width));
      /** the two widths when the left one gets the share `fa` of both */
      const split = (fa: number) => {
        const p = pair();
        if (!p) return null;
        const total = share(p.a.props.width) + share(p.b.props.width);
        const round = (v: number) => Math.round(v * 100) / 100;
        const a = round(Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, fa)) * total);
        return { ...p, wa: a, wb: round(total - a) };
      };
      const setShare = (fa: number) => {
        const s = split(fa);
        if (!s) return;
        editor.transact(() => {
          editor.updateBlock(s.a, { props: { width: s.wa } as never });
          editor.updateBlock(s.b, { props: { width: s.wb } as never });
        });
      };
      const showValue = () => {
        const p = pair();
        handle.hidden = !p;
        if (p) handle.setAttribute('aria-valuenow', String(Math.round(leftShare(p) * 100)));
      };
      handle.addEventListener('pointerdown', (e) => {
        const next = dom.nextElementSibling;
        if (!pair() || !next || e.button !== 0) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        const left = dom.getBoundingClientRect().left;
        const width = next.getBoundingClientRect().right - left;
        // while dragging only the picture changes; the document gets the widths once, as one step for Strg+Z
        const grid = dom.closest<HTMLElement>('.lp-columns');
        const before = grid?.style.getPropertyValue('--lp-columns') ?? '';
        let last: number | undefined;
        const move = (ev: PointerEvent) => {
          last = (ev.clientX - left) / width;
          const s = split(last);
          const list = editor.getParentBlock(id)?.children ?? [];
          if (!s || !grid) return;
          const preview = list.map((c) =>
            c.id === s.a.id ? { props: { width: s.wa } } : c.id === s.b.id ? { props: { width: s.wb } } : c,
          );
          grid.style.setProperty('--lp-columns', widths({ children: preview }));
        };
        const end = (keep: boolean) => () => {
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
          handle.removeEventListener('pointercancel', cancel);
          if (keep && last !== undefined) setShare(last);
          else grid?.style.setProperty('--lp-columns', before);
        };
        const up = end(true);
        const cancel = end(false);
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', cancel);
      });
      handle.addEventListener('dblclick', () => setShare(0.5));
      handle.addEventListener('keydown', (e) => {
        const p = pair();
        if (!p) return;
        if (e.key === 'Home') setShare(0.5);
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
          setShare(leftShare(p) + (e.key === 'ArrowRight' ? STEP : -STEP));
        else return;
        e.preventDefault();
      });
      // the parent's children are only known once the whole document is drawn
      queueMicrotask(showValue);
      return {
        dom,
        slot,
        update: (next) => {
          id = next.id;
          queueMicrotask(showValue);
          return true;
        },
      };
    },
  },
)();

/** ids of the outermost blocks in a dragged slice */
function draggedIds(content: Fragment): string[] {
  const ids: string[] = [];
  content.forEach((n) => {
    if (typeof n.attrs.id === 'string' && n.attrs.id) ids.push(n.attrs.id);
    else ids.push(...draggedIds(n.content));
  });
  return ids;
}

type Beside = { pos: number; side: 'left' | 'right'; change: ColumnChange };

/**
 * Where a block dragged in this editor would stand beside another: over the left or right edge of a block
 * (a top-level one, or one directly in a column). Null elsewhere, then BlockNote drops it above or below.
 */
export function besideAt(editor: AnyEditor, e: DragEvent): Beside | null {
  const view = editor.prosemirrorView;
  const slice = view?.dragging?.slice;
  if (!view || !slice) return null;
  const hit = view.posAtCoords({ left: e.clientX, top: e.clientY });
  if (!hit || hit.inside < 0) return null;
  const doc = view.state.doc;
  const $p = doc.resolve(hit.inside);
  let unit = doc.nodeAt(hit.inside)?.type.name === 'blockContainer' ? hit.inside : -1;
  for (let d = $p.depth; d > 0; d--) {
    const name = $p.node(d).type.name;
    if (name === 'column') break;
    if (name === 'blockContainer') unit = $p.before(d);
  }
  const node = unit >= 0 ? doc.nodeAt(unit) : null;
  const dom = node && (view.nodeDOM(unit) as HTMLElement | null);
  if (!node || !dom) return null;
  const box = dom.getBoundingClientRect();
  const zone = Math.min(64, box.width * 0.2);
  const side = e.clientX < box.left + zone ? 'left' : e.clientX > box.right - zone ? 'right' : null;
  if (!side || e.clientY < box.top || e.clientY > box.bottom) return null;
  const change = placeBeside(editor.document as Block[], draggedIds(slice.content), node.attrs.id, side, newId);
  return change && { pos: unit, side, change };
}

/** BlockNote's drop cursor: a vertical line where a block would go beside another (editor option dropCursor) */
export const columnDropCursor: DropCursorOptions = {
  color: false, // editor.css colours it
  hooks: {
    computeDropPosition: ({ editor, event, defaultPosition }) => {
      const beside = besideAt(editor, event);
      return beside
        ? { pos: beside.pos, orientation: beside.side === 'left' ? 'block-vertical-left' : 'block-vertical-right' }
        : defaultPosition;
    },
  },
};

/** For the drop event, before ProseMirror sees it: true when the block was put beside another. */
export function dropBeside(editor: AnyEditor, e: DragEvent): boolean {
  const beside = besideAt(editor, e);
  if (!beside) return false;
  e.preventDefault();
  e.stopPropagation();
  return applyColumnChange(editor, beside.change);
}
