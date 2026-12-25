import { TAG_RE } from '../../../../shared/document.ts';

const HIGHLIGHT = 'lp-tag';

/**
 * Shows #tags in a quieter colour without touching the document: the CSS Custom Highlight API paints
 * text ranges, the editor content stays plain text. Browsers without the API just skip it.
 */
export function paintTags(root: HTMLElement | null): void {
  const registry = typeof CSS !== 'undefined' ? CSS.highlights : undefined;
  if (!root || !registry || typeof Highlight === 'undefined') return;
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('pre, code, a, input, .lp-callout__head')) continue;
    for (const m of (node.textContent ?? '').matchAll(TAG_RE)) {
      const range = new Range();
      range.setStart(node, m.index + m[0].indexOf('#'));
      range.setEnd(node, m.index + m[0].length);
      ranges.push(range);
    }
  }
  registry.set(HIGHLIGHT, new Highlight(...ranges));
}

export function clearTags(): void {
  if (typeof CSS !== 'undefined') CSS.highlights?.delete(HIGHLIGHT);
}
