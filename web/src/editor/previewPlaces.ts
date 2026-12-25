// Where a live preview can go for the button "Vorschau" at a code block (ADR 0006). Pure code, tested without a
// browser (tests/previewPlaces.test.ts); views/day/PreviewAction.tsx offers and applies it.
import type { Block } from '../../../shared/document.ts';
import { previewOf, webLanguage } from '../../../shared/playground.ts';
import { type ColumnChange, columnOf, pathTo, placeBeside } from './columnOps.ts';

export type PreviewPlaces = {
  /** the preview that shows this code already: a second one would show the same, and it is only moved on request */
  existing: string | null;
  /** a new preview goes below this block: the last of the web code blocks that stand together */
  below: string;
  /** the existing or a new preview as a column right beside the code block; null when it is there or has no room */
  beside: ColumnChange | null;
};

export function previewPlaces(doc: Block[], id: string, newId: () => string): PreviewPlaces {
  const siblings = pathTo(doc, id)?.at(-2)?.children ?? doc;
  let last = siblings.findIndex((b) => b.id === id);
  const isWebCode = (b?: Block) => b?.type === 'codeBlock' && webLanguage(b.props?.language) !== null;
  while (isWebCode(siblings[last + 1])) last++;

  const existing = previewOf(doc, id);
  const here = columnOf(doc, id);
  const there = existing ? columnOf(doc, existing) : null;
  const isBeside = !!here && here.list.id === there?.list.id && here.column.id !== there.column.id;
  const fresh: Block = { id: newId(), type: 'codePreview', props: {}, children: [] };
  const change = isBeside
    ? null
    : placeBeside(existing ? doc : [...doc, fresh], [existing ?? fresh.id], id, 'right', newId);
  return {
    existing,
    below: siblings[last]?.id ?? id,
    // the cursor stays in the code; a new preview stands nowhere yet, so there is nothing to take out
    beside: change && { ...change, remove: existing ? change.remove : [], focus: undefined },
  };
}
