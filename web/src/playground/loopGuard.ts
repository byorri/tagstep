// Protection against endless loops (ADR 0006): every loop body starts with a call to the sandbox's guard, which
// stops the script once loops have kept one task busy for too long. Only insertions on the same line, so the
// line numbers in error messages stay those of the code as written.
import { parser } from '@lezer/javascript';

/** Name of the guard the sandbox defines (sandboxShim.ts); its argument is the line of the loop. */
export const GUARD = '__lpLoop';

type Insert = { at: number; text: string };

/** `firstLine`: the line the code starts on in its source, for the guard's message (a script inside HTML). */
export function guardLoops(code: string, firstLine = 1): string {
  const inserts: Insert[] = [];
  // lines counted once while the tree is walked in order: linear also for code with thousands of loops
  let counted = 0;
  let line = firstLine;
  const lineAt = (pos: number) => {
    for (; counted < pos; counted++) if (code.charCodeAt(counted) === 10) line++;
    return line;
  };
  parser.parse(code).iterate({
    enter(node) {
      if (node.name !== 'ForStatement' && node.name !== 'WhileStatement' && node.name !== 'DoStatement') return;
      const loop = node.node;
      const body = loop.name === 'DoStatement' ? loop.firstChild?.nextSibling : loop.lastChild;
      // unfinished code: the browser reports the syntax error, nothing to guard
      if (!body || body.type.isError || body.from === body.to) return;
      const call = `${GUARD}(${lineAt(loop.from)});`;
      if (body.name === 'Block') inserts.push({ at: body.from + 1, text: call });
      else inserts.push({ at: body.from, text: `{${call}` }, { at: body.to, text: '}' });
    },
  });
  const parts: string[] = [];
  let from = 0;
  for (const { at, text } of inserts.sort((a, b) => a.at - b.at)) {
    parts.push(code.slice(from, at), text);
    from = at;
  }
  parts.push(code.slice(from));
  return parts.join('');
}

// Comments and elements whose content is text come first and stay as they are; then <script> with its attributes,
// whose quoted values may contain ">". Each part also ends at the end of the source, as in the browser: an unclosed
// one (also a tag or a quoted value) is consumed once instead of being searched again from every later "<"
// (quadratic on hostile input).
const HTML_PARTS =
  /<!--[\s\S]*?(?:-->|$)|<(textarea|title|xmp|noscript)\b[^>]*(?:>|$)[\s\S]*?(?:<\/\1\s*>|$)|(<script\b((?:[^>"']|"[^"]*(?:"|$)|'[^']*(?:'|$))*)(?:>|$))([\s\S]*?)(<\/script\s*>|$)/gi;
const ATTRIBUTE = /([^\s"'=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;
// the types a browser runs as JavaScript (HTML standard), and no type at all
const JS_TYPE =
  /^(?:|module|(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/(?:jscript|livescript|javascript1\.[0-5]))$/;

function runsInline(attrs: string): boolean {
  let type = '';
  const seen = new Set<string>();
  for (const [, name, raw = ''] of attrs.matchAll(ATTRIBUTE)) {
    const key = name.toLowerCase();
    // the browser keeps the first of duplicate attributes
    if (seen.has(key)) continue;
    seen.add(key);
    if (key === 'src') return false;
    if (key === 'type')
      type = raw
        .replace(/^["']|["']$/g, '')
        .trim()
        .toLowerCase();
  }
  // shortcut: a type with a character reference (&#47;) is guarded without decoding, it may well be JavaScript
  return type.includes('&') || JS_TYPE.test(type);
}

/**
 * The same for the <script> elements of an HTML source; scripts with src or of another type stay as they are.
 * shortcut: loops in on…="…" attributes stay unguarded (the heartbeat stops them); guard them if learners need it.
 */
export function guardHtmlScripts(html: string): string {
  return html.replace(
    HTML_PARTS,
    (all: string, _text, open: string | undefined, attrs: string, body: string, close: string, at: number) => {
      // an unclosed script does not run (HTML standard, end of file in "text" mode)
      if (!open || !close || !runsInline(attrs)) return all;
      const firstLine = html.slice(0, at + open.length).split('\n').length;
      return open + guardLoops(body, firstLine) + close;
    },
  );
}
