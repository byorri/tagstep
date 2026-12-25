import type { BlockNoteEditor } from '@blocknote/core';
import type { Block } from '../../../shared/document.ts';

// biome-ignore lint/suspicious/noExplicitAny: serves the app's schema and the blocks rendered inside it
type AnyEditor = BlockNoteEditor<any, any, any>;

// editor.document converts the whole day each time; per state of the document it is done once for all readers
const snapshots = new WeakMap<object, Block[]>();
export function documentOf(editor: AnyEditor): Block[] {
  const state = editor.prosemirrorState.doc;
  let doc = snapshots.get(state);
  if (!doc) {
    doc = editor.document as Block[];
    snapshots.set(state, doc);
  }
  return doc;
}
