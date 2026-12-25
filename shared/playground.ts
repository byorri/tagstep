// What a live preview shows and the playground opens (ADR 0006): the HTML, CSS and JavaScript code blocks of
// a section. A section runs from the previous heading to the next one, in reading order (columns included).
import { type Block, blockText, withoutTags } from './document.ts';

export type WebLanguage = 'html' | 'css' | 'javascript';
export const WEB_LANGUAGES: readonly WebLanguage[] = ['html', 'css', 'javascript'];
export const LANGUAGE_LABELS: Record<WebLanguage, string> = { html: 'HTML', css: 'CSS', javascript: 'JavaScript' };

export const webLanguage = (language: unknown): WebLanguage | null =>
  language === 'html' || language === 'css' ? language : language === 'javascript' ? 'javascript' : null;

/** One code block of a section; `id` is null for code that is not (yet) in the notes. */
export type CodeSource = { id: string | null; language: WebLanguage; code: string };

function readingOrder(doc: Block[], out: Block[] = []): Block[] {
  for (const b of doc) {
    out.push(b);
    if (b.children?.length) readingOrder(b.children, out);
  }
  return out;
}

/** The blocks around `id` between two headings, in reading order, and the heading above them. */
function sectionBlocks(doc: Block[], id: string): { heading: Block | undefined; blocks: Block[] } | null {
  const all = readingOrder(doc);
  const at = all.findIndex((b) => b.id === id);
  if (at < 0) return null;
  let from = at;
  while (from > 0 && all[from - 1].type !== 'heading') from--;
  let to = at;
  while (to < all.length - 1 && all[to + 1].type !== 'heading') to++;
  return { heading: all[from - 1], blocks: all.slice(from, to + 1) };
}

/** The section around a block: its heading's text ('' before the first heading) and its web code blocks. */
export function sectionOf(doc: Block[], id: string): { title: string; sources: CodeSource[] } | null {
  const section = sectionBlocks(doc, id);
  if (!section) return null;
  const sources = section.blocks.flatMap((b): CodeSource[] => {
    const language = b.type === 'codeBlock' ? webLanguage(b.props?.language) : null;
    return language ? [{ id: b.id, language, code: blockText(b) }] : [];
  });
  return { title: section.heading ? withoutTags(blockText(section.heading)) : '', sources };
}

/** The live preview that shows the code block `id`: the next one in its section, else the last one before it. */
export function previewOf(doc: Block[], id: string): string | null {
  const blocks = sectionBlocks(doc, id)?.blocks ?? [];
  const isPreview = (b: Block) => b.type === 'codePreview';
  const after = blocks.slice(blocks.findIndex((b) => b.id === id)).find(isPreview);
  return (after ?? blocks.findLast(isPreview))?.id ?? null;
}

/** The file name a JavaScript source gets in error messages: 'script.js', 'script-2.js', … */
export const scriptName = (n: number) => (n === 0 ? 'script.js' : `script-${n + 1}.js`);

/**
 * One HTML document from the sources: `head` first (the sandbox's own script and policy), then the CSS, the HTML
 * and, only with `scripts`, the JavaScript. A whole HTML page in a source still works: the parser merges its
 * <html>/<body> into ours and applies its <style> anywhere.
 */
export function composeDocument(sources: CodeSource[], opts: { scripts: boolean; head?: string }): string {
  const of = (language: WebLanguage) => sources.filter((s) => s.language === language);
  const styles = of('css').map((s) => `<style>\n${s.code.replace(/<\/style/gi, '<\\/style')}\n</style>`);
  const scripts = opts.scripts
    ? of('javascript').map(
        (s, i) => `<script>${s.code.replace(/<\/script/gi, '<\\/script')}\n//# sourceURL=${scriptName(i)}\n</script>`,
      )
    : [];
  return [
    '<!doctype html>',
    '<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    opts.head ?? '',
    ...styles,
    '</head><body>',
    ...of('html').map((s) => s.code),
    ...scripts,
    '</body></html>',
  ].join('\n');
}

/**
 * The policy of /sandbox.html, where a run happens (ADR 0006): inline scripts and styles, but no network, no form
 * submission and only this app as the page around it. The server sends it, and Vite in development too.
 */
export const SANDBOX_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
  // every HTML string and every srcdoc passes the policies sandbox.html defines (no nested frame with scripts)
  "require-trusted-types-for 'script'",
  'trusted-types default lp-boot',
].join('; ');
