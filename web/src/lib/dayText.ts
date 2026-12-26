// A day as plain text, for the moment its page cannot be shown (ErrorView).
import type { Block } from '../../../shared/document.ts';
import { toMarkdown } from '../../../shared/markdown.ts';

/** Readable text; a document that not even this can read comes out as it is stored. */
export function textOf(doc: Block[], root = doc): string {
  try {
    return toMarkdown(doc, undefined, { root }).trim();
  } catch {
    return JSON.stringify(doc, null, 1);
  }
}

/** The new and changed blocks, compared by their text; the whole day when nobody knows what the server has. */
export function unsentText(doc: Block[], saved: Block[] | null): string {
  if (!saved) return textOf(doc);
  const known = new Map(saved.map((b) => [b.id, textOf([b], saved)]));
  return textOf(
    doc.filter((b) => known.get(b.id) !== textOf([b], doc)),
    doc,
  );
}
