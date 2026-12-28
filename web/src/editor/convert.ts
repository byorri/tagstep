// "Umwandeln" in the editor (ADR 0021): block menu, toolbar, floating toolbar and keys all come through convert().
// What would be lost is asked about first (CONVERT_ASK_EVENT, answered in DayEditor); then everything changes in one
// transaction and one undo step.
import { Extension } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node } from '@tiptap/pm/model';
import { type EditorState, Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { Block, CalloutKind } from '../../../shared/document.ts';
import { localToday, nextLessonDay } from '../lib/dates.ts';
import { daysOff } from '../lib/daysOff.ts';
import { askConvert } from '../lib/events.ts';
import { newId } from './columns.ts';
import { type ConvertTo, isAlready, type Picked, type Plan, planConversion } from './convertOps.ts';
import { ALL_LANGUAGES, preferredLanguage } from './languages.ts';
import type { LpEditor } from './schema.tsx';

export const TEXT: ConvertTo = { type: 'paragraph' };
export const HEADING: ConvertTo = { type: 'heading' };
export const BULLET: ConvertTo = { type: 'bulletListItem' };
export const NUMBERED: ConvertTo = { type: 'numberedListItem' };
export const CODE: ConvertTo = { type: 'codeBlock' };
/** Strg+Umschalt+1 to 5, in the order of the toolbar */
export const MARKER_KEYS: CalloutKind[] = ['frage', 'merksatz', 'fehler', 'tipp', 'erklaerung'];
export const marker = (kind: CalloutKind): ConvertTo => ({ type: 'callout', props: { kind } });

const env = () => ({
  newId,
  language: preferredLanguage(),
  languageName: (id: string) => ALL_LANGUAGES[id]?.name ?? id,
  today: localToday(),
  nextDue: nextLessonDay(localToday(), daysOff()),
});
const documentOf = (editor: LpEditor) => editor.document as unknown as Block[];

/** The blocks the selection touches with at least one character; a passage when it stays within one block's text. */
export function pickedIn(state: EditorState): Picked {
  const { from, to, empty, $from, $to } = state.selection;
  const touched: { id: string; start: number; end: number }[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    const content = node.firstChild;
    if (node.type.name !== 'blockContainer' || !content) return;
    const start = pos + 2;
    const end = start + content.content.size;
    // a selection dragged to the start of the next line does not mean that line
    const inside = empty
      ? from >= start && from <= end
      : start === end
        ? from <= start && to >= end
        : from < end && to > start;
    if (inside || (!content.isTextblock && from <= start && to >= end)) touched.push({ id: node.attrs.id, start, end });
  });
  const ids = touched.map((t) => t.id);
  if (empty || touched.length !== 1 || !$from.sameParent($to) || !$from.parent.isTextblock) return { ids };
  const { start, end } = touched[0];
  return from <= start && to >= end ? { ids } : { ids, part: { from: from - start, to: to - start } };
}

/** where the text of a block starts and ends in the document */
function textRange(doc: Node, id: string): { from: number; to: number } | null {
  const found: { from: number; to: number }[] = [];
  doc.descendants((node, pos) => {
    if (!found.length && node.type.name === 'blockContainer' && node.attrs.id === id && node.firstChild)
      found.push({ from: pos + 2, to: pos + 2 + node.firstChild.content.size });
    return !found.length;
  });
  return found[0] ?? null;
}

/** a change of kinds that is meant: the guard in convertKeys lets it pass */
const MEANT = 'lp-meant';

function apply(editor: LpEditor, plan: Plan, keepSelection: boolean) {
  const { selection } = editor.prosemirrorState;
  // both ends of the selection as a place in a block's text: positions shift when a block changes its type
  const spots = [selection.$anchor, selection.$head].map(($p) => ({
    id: $p.depth > 0 ? String($p.node(-1).attrs.id ?? '') : '',
    offset: $p.parentOffset,
  }));
  editor.transact((tr) => closeHistory(tr));
  editor.transact((tr) => {
    tr.setMeta(MEANT, true);
    for (const r of plan.replace) editor.replaceBlocks(r.ids, r.with as never);
    for (const { id, ...block } of plan.update) editor.updateBlock(id, block as never);
    const first = textRange(tr.doc, plan.result[0]);
    const last = textRange(tr.doc, plan.result[plan.result.length - 1]);
    if (!first || !last) return;
    let [anchor, head] = [last.to, last.to];
    if (keepSelection) {
      const kept = plan.replace.length ? [] : spots.map(({ id, offset }) => ({ at: textRange(tr.doc, id), offset }));
      const places = kept.flatMap(({ at, offset }) => (at ? [Math.min(at.from + offset, at.to)] : []));
      [anchor, head] = places.length === 2 ? places : [first.from, last.to];
    }
    tr.setSelection(TextSelection.create(tr.doc, anchor, head)).scrollIntoView();
  });
  editor.transact((tr) => closeHistory(tr));
  editor.focus();
  keepSelectionUntilDrawn(editor);
}

/** React draws a new marker a moment later. Until then its text is not on the page, the browser cuts the marked text
 * short, and ProseMirror takes that over. Once the text is there, the selection is set again, in the editor and on the
 * page, unless something was written meanwhile. A key or a click comes first: it works on the right selection, and the
 * cursor stays where it was moved to. */
function keepSelectionUntilDrawn(editor: LpEditor) {
  const view = editor.prosemirrorView;
  const { doc, selection: wanted } = view.state;
  const waiting = new AbortController();
  const over = () => view.isDestroyed || view.state.doc !== doc;
  const settle = () => {
    waiting.abort();
    if (over()) return;
    if (!view.state.selection.eq(wanted))
      editor.transact((tr) => tr.setSelection(TextSelection.create(tr.doc, wanted.anchor, wanted.head)));
    if (view.hasFocus()) view.focus(); // also when only the page has lost it and ProseMirror has not noticed yet
  };
  for (const type of ['keydown', 'pointerdown'])
    document.addEventListener(type, settle, { capture: true, signal: waiting.signal });
  const drawn = () => [wanted.anchor, wanted.head].every((pos) => view.domAtPos(pos).node.isConnected);
  const next = (frames: number) =>
    requestAnimationFrame(() => {
      if (waiting.signal.aborted) return;
      if (over() || drawn() || frames === 0) settle();
      else next(frames - 1);
    });
  next(60);
}

/** Shows another version of the whole day, from another device or an earlier one: whatever changed its kind there did so
 * on purpose. Stopped by the guard, the old text would stay here and be sent as the newest version. */
export function showVersion(editor: LpEditor, doc: unknown[]): void {
  editor.transact((tr) => {
    tr.setMeta(MEANT, true);
    editor.replaceBlocks(editor.document, (doc.length ? doc : [{ type: 'paragraph' }]) as never);
  });
}

export type ConvertRequest = { to: ConvertTo; losses: string[]; sources: string[]; run: () => void };

/**
 * Turns what is picked into `to`. False when there is nothing to convert, so the caller can insert instead.
 * `keepSelection`: the text stays marked, for the floating toolbar and keys; else writing goes on at its end.
 */
export function convert(editor: LpEditor, picked: Picked, to: ConvertTo, keepSelection = false): boolean {
  const plan = planConversion(documentOf(editor), picked, to, env());
  if (!plan) return false;
  // worked out again when confirmed: a new question gets its date then, and ids are new
  const run = () => {
    const now = planConversion(documentOf(editor), picked, to, env());
    if (now) apply(editor, now, keepSelection);
  };
  if (plan.losses.length) askConvert({ to, losses: plan.losses, sources: plan.sources, run });
  else run();
  return true;
}

/** The blocks an entry of the block menu means: all marked ones when this block is one of several, else this one. */
export function pickedForBlock(editor: LpEditor, id: string): Picked {
  const { ids } = pickedIn(editor.prosemirrorState);
  return { ids: ids.length > 1 && ids.includes(id) ? ids : [id] };
}

/**
 * A tool of the toolbar: marked text is converted, and so is a paragraph (or for a marker another marker) that only
 * holds the cursor. False everywhere else, then the tool inserts its block below, as it always did.
 */
export function convertForTool(editor: LpEditor, to: ConvertTo): boolean {
  const { block } = editor.getTextCursorPosition();
  const picked = pickedIn(editor.prosemirrorState);
  if (editor.prosemirrorState.selection.empty) {
    const here = block.type === 'paragraph' || (block.type === 'callout' && to.type === 'callout');
    if (!here || to.type === 'codeBlock') return false;
  } else if (picked.ids.length === 1 && editor.getBlock(picked.ids[0])?.type === 'codeBlock') return false;
  if (convert(editor, picked, to)) return true;
  // already what was asked for: nothing to do, but the cursor goes on as after a change
  const first = editor.getBlock(picked.ids[0]);
  if (!first || !isAlready(first as unknown as Block, to)) return false;
  editor.setTextCursorPosition(picked.ids[picked.ids.length - 1], 'end');
  editor.focus();
  return true;
}

/**
 * Keys, and a guard for the ways BlockNote turns a block into another by itself (Backspace at its start, "- " or "# "
 * typed there, the slash menu): a marker with a source, a date or a reference would lose them without a word. Such a
 * change is stopped and done through convert(), which keeps the source as text and asks about the rest.
 */
export function convertKeys(getEditor: () => LpEditor | null) {
  const key = (to: ConvertTo) => () => {
    const editor = getEditor();
    if (!editor) return false;
    const picked = pickedIn(editor.prosemirrorState);
    const only = picked.ids.length === 1 ? editor.getBlock(picked.ids[0]) : undefined;
    // code is converted from its block menu only: a slip of the hand must not turn it into text
    if (!picked.ids.length || (only && (only.type === 'codeBlock' || !Array.isArray(only.content)))) return false;
    convert(editor, picked, to, true);
    return true;
  };
  return Extension.create({
    name: 'lpConvert',
    priority: 20_000,
    addKeyboardShortcuts() {
      const headings = [1, 2, 3, 4, 5, 6].map((level) => [
        `Mod-Alt-${level}`,
        key({ type: 'heading', props: { level } }),
      ]);
      return {
        ...Object.fromEntries(MARKER_KEYS.map((kind, i) => [`Mod-Shift-${i + 1}`, key(marker(kind))])),
        // BlockNote's own keys: there they change only the first of several marked blocks
        'Mod-Shift-6': key({ type: 'toggleListItem' }),
        'Mod-Shift-7': key(NUMBERED),
        'Mod-Shift-8': key(BULLET),
        'Mod-Shift-9': key({ type: 'checkListItem' }),
        'Mod-Alt-0': key(TEXT),
        ...Object.fromEntries(headings),
        'Mod-Alt-q': key({ type: 'quote' }),
        'Mod-Alt-c': key(CODE),
        // at the end of a block Entf pulls the next one up: a marker becomes text first, as with the backspace key
        Delete: () => {
          const editor = getEditor();
          const { selection, doc } = this.editor.state;
          const { $from } = selection;
          if (!editor || !selection.empty || $from.parentOffset !== $from.parent.content.size) return false;
          const below: Node[] = [];
          doc.nodesBetween($from.pos, doc.content.size, (node, pos) => {
            if (!below.length && pos >= $from.pos && node.type.name === 'blockContainer') below.push(node);
            return !below.length;
          });
          if (!below.length || !holdsMore(below[0])) return false;
          return convert(editor, { ids: [below[0].attrs.id] }, TEXT);
        },
      };
    },
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: new PluginKey('lp-convert-guard'),
          filterTransaction: (tr) => {
            const editor = getEditor();
            if (!editor || !tr.docChanged || tr.getMeta(MEANT) || tr.getMeta('history$')) return true;
            const turned = turnedMarker(tr);
            if (!turned) return true;
            const { id, now, typed } = turned;
            queueMicrotask(() => {
              // "- " typed at the start of a marker: the sign goes, as it does everywhere else
              const at = typed > 0 && textRange(editor.prosemirrorState.doc, id);
              if (at) editor.transact((t) => t.delete(at.from, at.from + typed));
              convert(editor, { ids: [id] }, { type: now.type.name, props: { ...now.attrs } });
            });
            return false;
          },
        }),
      ];
    },
  });
}

/** a marker with a source, a date set by hand, "geklärt" or a reference: more than a plain block can hold */
function holdsMore(container: Node): boolean {
  const block = container.firstChild;
  if (block?.type.name !== 'callout') return false;
  const { source, wiedervorlage, status, about } = block.attrs;
  return !!source || status === 'geklaert' || !!about || (!!wiedervorlage && wiedervorlage !== env().nextDue);
}

/** The marker with more than text in it that this transaction turns into another kind of block, if there is one. */
function turnedMarker(tr: Transaction): { id: string; now: Node; typed: number } | null {
  const start = tr.before.content.findDiffStart(tr.doc.content);
  const end = tr.before.content.findDiffEnd(tr.doc.content);
  if (start === null || !end) return null;
  const markers = new Map<string, Node>();
  tr.before.nodesBetween(Math.min(start, end.a), Math.max(start, end.a), (node) => {
    if (node.type.name === 'blockContainer' && holdsMore(node)) markers.set(node.attrs.id, node);
  });
  if (!markers.size) return null;
  const turned: { id: string; now: Node; typed: number }[] = [];
  tr.doc.nodesBetween(Math.min(start, end.b), Math.max(start, end.b), (node) => {
    const was = node.type.name === 'blockContainer' ? markers.get(node.attrs.id)?.firstChild : null;
    const now = node.firstChild;
    if (!turned.length && was && now?.isTextblock && now.type.name !== 'callout')
      turned.push({ id: node.attrs.id, now, typed: was.content.size - now.content.size });
  });
  return turned[0] ?? null;
}
