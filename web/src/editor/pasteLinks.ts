import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { newId } from './columns.ts';
import { blocksWithin, type Entry, renamedIds, sliceBlocks, withCopiedIds } from './pasteMatch.ts';

// A question from "Frage dazu" names its block by id (prop `about`). BlockNote gives every pasted block a new id
// (UniqueID, priority 10000), so cut and paste, the usual way to rearrange notes, would cut the link. This plugin
// notes the ids of what is copied or cut (the clipboard of BlockNote carries none), finds those blocks again in what
// is pasted, and once the new ids are set, points the questions at the new id of their block. Moving by drag or
// Ctrl+Shift+Arrow keeps ids and needs none of this.

const key = new PluginKey('lp-paste-links');
const MARK_TYPE = 'application/x-lernpilot-copy';

export const pasteLinks = Extension.create({
  name: 'lpPasteLinks',
  priority: 20_000,
  addProseMirrorPlugins() {
    let pasted: Entry[] | null = null;
    let copied: Entry[] = [];
    // marks the clipboard as this editor's last copy: text that only looks the same (from another app, another tab
    // or an older copy) never takes the remembered ids
    let mark = '';
    let fromCopy = false;
    let waiting: { old: Entry[]; from: number; to: number } | null = null;
    const move = (t: Transaction) => {
      if (waiting) waiting = { ...waiting, from: t.mapping.map(waiting.from, -1), to: t.mapping.map(waiting.to, 1) };
    };
    const remember = (view: EditorView) => {
      copied = sliceBlocks(view.state.selection.content().content);
      mark = newId();
      return false; // copying itself is left to BlockNote
    };
    // BlockNote clears the clipboard and fills it in its own handler; this listener runs after it
    const addMark = (e: ClipboardEvent) => {
      if (mark) e.clipboardData?.setData(MARK_TYPE, mark);
    };
    return [
      new Plugin({
        key,
        view: (view) => {
          view.dom.addEventListener('copy', addMark);
          view.dom.addEventListener('cut', addMark);
          return {
            destroy: () => {
              view.dom.removeEventListener('copy', addMark);
              view.dom.removeEventListener('cut', addMark);
            },
          };
        },
        props: {
          handleDOMEvents: {
            copy: remember,
            cut: remember,
            paste: (_view, e) => {
              fromCopy = !!mark && e.clipboardData?.getData(MARK_TYPE) === mark;
              return false; // pasting itself is left to BlockNote
            },
          },
          transformPasted: (slice) => {
            const found = sliceBlocks(slice.content);
            const list = fromCopy ? withCopiedIds(copied, found) : found;
            fromCopy = false;
            pasted = list.some((e) => e.id) ? list : null;
            return slice;
          },
        },
        appendTransaction: (trs, _old, state) => {
          // ProseMirror calls this again for the transactions appended after the paste (UniqueID sets the new
          // ids there), with only those: the paste's range is kept and mapped along until the ids are set
          const paste = pasted && trs.find((t) => t.getMeta('uiEvent') === 'paste' || t.getMeta('uiEvent') === 'drop');
          if (paste && pasted) {
            let range: [number, number] | null = null;
            for (const step of paste.steps)
              step.getMap().forEach((_a, _b, start, end) => {
                range = range ? [Math.min(range[0], start), Math.max(range[1], end)] : [start, end];
              });
            waiting = range ? { old: pasted, from: range[0], to: range[1] } : null;
            pasted = null;
            for (const t of trs.slice(trs.indexOf(paste) + 1)) move(t);
          } else if (waiting) for (const t of trs) move(t);
          if (!waiting) return null;
          const { from, to } = waiting;
          const now = blocksWithin(state.doc, from, to);
          if (now.some((e) => e.id === null)) return null; // new ids not set yet: wait for the next round
          const renamed = renamedIds(waiting.old, now);
          waiting = null;
          if (!renamed.size) return null;
          const present = new Set(blocksWithin(state.doc).map((e) => e.id));
          const tr = state.tr;
          state.doc.descendants((n, pos) => {
            const about = n.type.name === 'callout' ? (n.attrs.about as string) : '';
            const next = about && renamed.get(about);
            if (!next) return;
            // inside the paste: copied together, so the copy belongs to the copy. Elsewhere: only after a cut,
            // when the old block is gone; after a copy the question keeps its original block
            if ((pos >= from && pos <= to) || !present.has(about)) tr.setNodeAttribute(pos, 'about', next);
          });
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});
