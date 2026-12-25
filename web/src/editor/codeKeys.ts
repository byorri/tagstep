// Keys inside a code block: Emmet on Tab (HTML, CSS), indentation on Enter, closing brackets and quotes, Strg+/ for
// comments. The same functions serve the playground's editor (web/src/playground/CodeEditor.tsx).
// The functions take the block's text and the cursor offset and return the edit, so they are tested without a browser.
import { closeHistory } from '@tiptap/pm/history';
import { TextSelection } from '@tiptap/pm/state';
import expand, { extract, resolveConfig } from 'emmet';
import type { KeyboardEvent } from 'react';
import type { LpEditor } from './schema.tsx';

/** Replace text[from, to) with `text`, then put the cursor at `cursor` (offsets into the block's text). */
export type CodeEdit = { from: number; to: number; text: string; cursor: number };

const INDENT = '  ';
const MAX_LINE = 300;
const CURSOR = '\u0001';
const MARKUP = new Set(['html', 'vue-html', 'xml', 'svg']);
const STYLESHEET = new Set(['css', 'scss', 'less', 'postcss']);
const field = (index: number, placeholder: string) => (index === 1 ? CURSOR : '') + placeholder;

// Emmet turns any word into a tag (foo -> <foo></foo>); only names of real elements and Emmet's own snippets expand.
const HTML_ELEMENTS =
  'a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p picture pre progress q rp rt ruby s samp script search section select slot small source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr track u ul var video wbr svg';
const KNOWN_TAGS = new Set([
  ...HTML_ELEMENTS.split(' '),
  ...Object.keys(resolveConfig({ type: 'markup', syntax: 'html' }).snippets),
]);
// Emmet guesses a property for any letters (foo -> font); a guess must name a known property.
// Emmet's snippets miss newer properties, hence the short addition.
const KNOWN_PROPERTIES = new Set([
  ...Object.values(resolveConfig({ type: 'stylesheet', syntax: 'css' }).snippets).map((s) => s.split(':')[0].trim()),
  ...'accent-color appearance aspect-ratio backdrop-filter block-size caret-color column-gap container container-name container-type content-visibility filter hyphens inline-size inset inset-block inset-inline isolation margin-block margin-inline mix-blend-mode object-fit object-position overscroll-behavior padding-block padding-inline place-content place-items place-self rotate scale scroll-behavior scroll-margin scroll-padding scroll-snap-align scroll-snap-type touch-action translate will-change'.split(
    ' ',
  ),
]);
const isProperty = (name: string) => KNOWN_PROPERTIES.has(name) || /^--?[a-z]/.test(name);

function lineBefore(text: string, pos: number) {
  const start = text.lastIndexOf('\n', pos - 1) + 1;
  const line = text.slice(start, pos);
  return { start, line, indent: /^[ \t]*/.exec(line)?.[0] ?? '' };
}

function withCursor(from: number, to: number, out: string): CodeEdit {
  const at = out.indexOf(CURSOR);
  const text = out.replaceAll(CURSOR, '');
  return { from, to, text, cursor: from + (at < 0 ? text.length : at) };
}

const DECLARATION = /^([a-z-]+)\s*:\s*(\S[^;{}]*)$/i;

/**
 * `.klasse display: flex; gap: 1rem` -> the selector and its declarations. The selector may itself hold colons
 * (`nav a:hover color: red`), so the first split from the left whose declarations all name properties wins.
 */
function splitRule(typed: string): { selector: string; declarations: string[] } | null {
  if (/[{}]/.test(typed)) return null;
  for (const space of typed.matchAll(/\s+/g)) {
    const selector = typed.slice(0, space.index).trim();
    // "a:hover" is a selector, "disply: flex" or "x;" is a declaration that did not match: no rule then
    if (/;|:\s/.test(selector)) return null;
    const parsed = typed
      .slice(space.index + space[0].length)
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => DECLARATION.exec(d));
    if (!selector || !parsed.length) continue;
    const declarations = parsed.flatMap((m) =>
      m && isProperty(m[1].toLowerCase()) ? [`${m[1]}: ${m[2].trim()}`] : [],
    );
    if (declarations.length === parsed.length) return { selector, declarations };
  }
  return null;
}

const STRIP_CSS = /\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g;
const STRIP_SCSS = /\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\/[^\n]*/g;

function stylesheetTab(language: string, text: string, pos: number): CodeEdit | null {
  const { start, line, indent } = lineBefore(text, pos);
  const typed = line.slice(indent.length);
  // braces in comments and strings do not count; inside an open comment nothing expands
  // a // line comment counts in SCSS and Less only: in plain CSS `//` can be part of a URL
  const scssLike = language !== 'css';
  const before = text.slice(0, pos).replace(scssLike ? STRIP_SCSS : STRIP_CSS, '');
  if (before.includes('/*')) return null;
  if (scssLike && /\/\/[^\n]*$/.test(text.slice(0, pos).split('\n').pop() ?? '')) return null;
  const depth = (before.match(/{/g)?.length ?? 0) - (before.match(/}/g)?.length ?? 0);
  if (depth <= 0) {
    const rule = splitRule(typed);
    if (!rule) return null;
    const body = rule.declarations.map((d) => `${indent}${INDENT}${d};`).join('\n');
    return withCursor(start + indent.length, pos, `${rule.selector} {\n${body}${CURSOR}\n${indent}}`);
  }
  // inside a rule: the line holds only the abbreviation, so a value being typed after "display:" is left alone
  if (!/^[a-z][\w:#.%!+-]*$/i.test(typed)) return null;
  const out = expand(typed, {
    type: 'stylesheet',
    syntax: 'css',
    options: { 'stylesheet.fuzzySearchMinScore': 0.5, 'output.field': field },
  });
  const property = out.split(':')[0].trim();
  if (!isProperty(property)) return null;
  return withCursor(start + indent.length, pos, out);
}

// a start or end tag up to its real end: a ">" inside a quoted attribute value does not end it
const TAG = /<(\/?)([a-z][^\s/>]*)(?:[^>"']|"[^"]*"|'[^']*')*>/y;

/**
 * Inside <!-- -->, <script> or <style> the text is not markup, so Emmet stays out. Read in order like a browser:
 * a comment ends at -->, script and style only at their own end tag, whatever looks like a tag in between.
 */
function notMarkup(text: string, pos: number): boolean {
  const s = text.slice(0, pos).toLowerCase();
  let i = s.indexOf('<');
  while (i >= 0) {
    let resume = i + 1;
    TAG.lastIndex = i;
    const tag = TAG.exec(s);
    if (s.startsWith('<!--', i)) {
      const end = s.indexOf('-->', i + 4);
      if (end < 0) return true;
      resume = end + 3;
    } else if (tag) {
      resume = i + tag[0].length;
      if (!tag[1] && (tag[2] === 'script' || tag[2] === 'style')) {
        const close = new RegExp(`</${tag[2]}[\\s/>]`, 'g');
        close.lastIndex = resume;
        const found = close.exec(s);
        if (!found) return true;
        resume = found.index + found[0].length;
      }
    }
    i = s.indexOf('<', resume);
  }
  return false;
}

function markupTab(text: string, pos: number): CodeEdit | null {
  if (notMarkup(text, pos)) return null;
  const { start, line, indent } = lineBefore(text, pos);
  if (line.lastIndexOf('<') > line.lastIndexOf('>')) return null; // inside a tag
  const found = extract(line, line.length, { type: 'markup', lookAhead: false });
  if (!found?.abbreviation) return null;
  const abbr = found.abbreviation;
  // element names stand at the start or after an operator; text in {} and attributes in [] do not count
  const names = abbr
    .replace(/\{[^}]*\}|\[[^\]]*\]|"[^"]*"|'[^']*'/g, '')
    .split(/[>+^()*]/)
    .map((part) => /^[a-z][\w:-]*/i.exec(part)?.[0])
    .filter((name): name is string => !!name);
  if (!names.length && !/^[.#!]/.test(abbr)) return null;
  if (names.some((n) => !KNOWN_TAGS.has(n.toLowerCase()))) return null;
  const out = expand(abbr, {
    type: 'markup',
    syntax: 'html',
    variables: { lang: 'de' },
    options: { 'output.field': field, 'output.indent': INDENT, 'output.baseIndent': indent },
  });
  return withCursor(start + found.start, pos, out);
}

/** Tab: expand an Emmet abbreviation before the cursor, or null to indent as usual. */
export function tabEdit(language: string, text: string, pos: number): CodeEdit | null {
  // an abbreviation is short; a long pasted line is not searched for one (splitRule tries every space)
  if (pos - text.lastIndexOf('\n', pos - 1) > MAX_LINE) return null;
  if (MARKUP.has(language)) return markupTab(text, pos);
  if (STYLESHEET.has(language)) return stylesheetTab(language, text, pos);
  return null;
}

const PAIRS: Record<string, string> = { '{': '}', '(': ')', '[': ']' };
const VOID = new Set('area base br col embed hr img input link meta source track wbr'.split(' '));

/** Enter: keep the indentation of the line, one level more after an opening bracket or tag; null for a plain newline. */
export function enterEdit(language: string, text: string, pos: number): CodeEdit | null {
  const { indent, line } = lineBefore(text, pos);
  const lineEnd = text.indexOf('\n', pos);
  const after = text.slice(pos, lineEnd < 0 ? text.length : lineEnd);
  const last = line.trimEnd().slice(-1);
  const tag = MARKUP.has(language) ? /<([a-z][\w-]*)(?:\s[^<>]*)?>$/i.exec(line.trimEnd()) : null;
  const opens = !!PAIRS[last] || (!!tag && !VOID.has(tag[1].toLowerCase()) && !line.trimEnd().endsWith('/>'));
  const rest = after.trimStart();
  const closes = (PAIRS[last] && rest.startsWith(PAIRS[last])) || (tag && rest.startsWith(`</${tag[1]}`));
  if (opens && closes) {
    const inner = `\n${indent}${INDENT}`;
    return { from: pos, to: pos + after.length - rest.length, text: `${inner}\n${indent}`, cursor: pos + inner.length };
  }
  if (opens)
    return { from: pos, to: pos, text: `\n${indent}${INDENT}`, cursor: pos + 1 + indent.length + INDENT.length };
  if (indent && line.trim()) return { from: pos, to: pos, text: `\n${indent}`, cursor: pos + 1 + indent.length };
  return null;
}

const CLOSING = new Set([')', ']', '}']);
const QUOTES = new Set(['"', "'", '`']);

/**
 * A bracket or quote typed with nothing selected: an opening one gets its partner when nothing but space or a
 * closing character follows; a closing one typed in front of the same character steps over it. In text a quote
 * after a letter is an apostrophe (don't), so it stays single. null: the character is typed as usual.
 */
export function pairEdit(text: string, pos: number, key: string): CodeEdit | null {
  const next = text[pos] ?? '';
  const prev = text[pos - 1] ?? '';
  // an odd run of backslashes before it makes the quote part of the text (\"), not its end
  if (QUOTES.has(key) && next === key) {
    let run = 0;
    while (text[pos - 1 - run] === '\\') run++;
    if (run % 2 === 1) return null;
  }
  if ((CLOSING.has(key) || QUOTES.has(key)) && next === key) return { from: pos, to: pos, text: '', cursor: pos + 1 };
  const free = next === '' || /\s/.test(next) || CLOSING.has(next) || next === ';' || next === ',';
  if (!free) return null;
  if (PAIRS[key]) return { from: pos, to: pos, text: key + PAIRS[key], cursor: pos + 1 };
  if (QUOTES.has(key) && !/[\p{L}\p{N}_\\]/u.test(prev))
    return { from: pos, to: pos, text: key + key, cursor: pos + 1 };
  return null;
}

/** Backspace right between a pair just opened, `(|)`: both go. */
export function backspaceEdit(text: string, pos: number): CodeEdit | null {
  const prev = text[pos - 1] ?? '';
  const next = text[pos] ?? '';
  const pair = PAIRS[prev] === next || (QUOTES.has(prev) && next === prev);
  return pair && prev ? { from: pos - 1, to: pos + 1, text: '', cursor: pos - 1 } : null;
}

const COMMENTS: Record<string, [string, string]> = {
  html: ['<!-- ', ' -->'],
  'vue-html': ['<!-- ', ' -->'],
  xml: ['<!-- ', ' -->'],
  svg: ['<!-- ', ' -->'],
  css: ['/* ', ' */'],
};
const lineComment = (language: string): [string, string] | null =>
  COMMENTS[language] ??
  (['javascript', 'typescript', 'jsx', 'tsx', 'scss', 'less', 'java', 'c', 'cpp', 'csharp', 'php'].includes(language)
    ? ['// ', '']
    : language === 'python' || language === 'shellscript' || language === 'yaml'
      ? ['# ', '']
      : null);

/**
 * Strg+/: the lines from `from` to `to` become comments, or stop being comments if all of them already are
 * (empty lines do not count). One edit over those lines; the cursor stays on its character.
 */
export function commentEdit(language: string, text: string, from: number, to: number): CodeEdit | null {
  const marks = lineComment(language);
  if (!marks) return null;
  const [open, close] = marks;
  const start = text.lastIndexOf('\n', from - 1) + 1;
  const endBreak = text.indexOf('\n', to);
  const end = endBreak < 0 ? text.length : endBreak;
  const lines = text.slice(start, end).split('\n');
  const used = lines.filter((l) => l.trim());
  const bare = (m: string) => m.trim();
  const commented = (l: string) => l.trim().startsWith(bare(open)) && l.trimEnd().endsWith(bare(close));
  const undo = used.length > 0 && used.every(commented);
  const indent = Math.min(...used.map((l) => /^\s*/.exec(l)?.[0].length ?? 0));
  let shift = 0; // how far the cursor's line moved before the cursor
  let offset = start;
  const out = lines.map((l) => {
    const lineStart = offset;
    offset += l.length + 1;
    if (!l.trim()) return l;
    let next: string;
    let added: number; // characters added (or, negative, removed) in front of the code of this line
    if (undo) {
      const lead = /^\s*/.exec(l)?.[0] ?? '';
      let body = l.slice(lead.length);
      const before = body.length;
      body = body.startsWith(open) ? body.slice(open.length) : body.slice(bare(open).length);
      added = body.length - before;
      if (close)
        body = body.endsWith(close) ? body.slice(0, -close.length) : body.trimEnd().slice(0, -bare(close).length);
      next = lead + body;
    } else {
      next = l.slice(0, indent) + open + l.slice(indent) + close;
      added = open.length;
    }
    if (from >= lineStart && from <= lineStart + l.length)
      shift = from - lineStart >= indent ? Math.max(added, lineStart + indent - from) : 0;
    return next;
  });
  const replaced = out.join('\n');
  return {
    from: start,
    to: end,
    text: replaced,
    cursor: Math.max(start, Math.min(start + replaced.length, from + shift)),
  };
}

/**
 * Runs before BlockNote's own keys (capture phase on the editor's wrapper). Without an edit the key goes on to
 * BlockNote: Tab indents by two spaces, Enter adds a newline and twice at the end leaves the block.
 * An expansion or a comment is its own undo step: Strg+Z takes back neither the typing before it nor after it.
 * `format`: Umschalt+Alt+F, the block's "Formatieren" (it needs Prettier and the block's notes, see DayEditor).
 */
export function handleCodeKey(editor: LpEditor, e: KeyboardEvent<HTMLElement>, format?: (id: string) => void): void {
  if (e.nativeEvent.isComposing) return;
  const view = editor.prosemirrorView;
  // only keys typed into the text itself; the language picker and other controls in the block keep their keys
  if (!view || e.target !== view.dom || !view.hasFocus()) return;
  const { selection } = view.state;
  const { $from } = selection;
  if ($from.parent.type.name !== 'codeBlock' || selection.$to.parent !== $from.parent) return;
  const language = String($from.parent.attrs.language ?? '');
  const text = $from.parent.textContent;
  const at = $from.parentOffset;
  const ctrl = e.ctrlKey || e.metaKey;
  let edit: CodeEdit | null = null;
  let ownStep = false;
  if (e.shiftKey && e.altKey && !ctrl && e.code === 'KeyF' && format) {
    e.preventDefault();
    e.stopPropagation();
    const id = editor.getTextCursorPosition().block.id;
    format(id);
    return;
  }
  // AltGr (Strg+Alt on Windows) types { [ ] } on a German keyboard: that is typing, not a shortcut
  const altGr = e.nativeEvent.getModifierState?.('AltGraph') || (e.ctrlKey && e.altKey);
  const plain = !ctrl && !e.altKey;
  // Strg+# is VS Code's key on a German keyboard, where / needs Shift; Strg+/ elsewhere
  if (ctrl && !e.altKey && (e.key === '/' || e.key === '#' || e.code === 'NumpadDivide')) {
    edit = commentEdit(language, text, at, selection.$to.parentOffset);
    ownStep = true;
  } else if (!selection.empty) return;
  else if (plain && !e.shiftKey && (e.key === 'Tab' || e.key === 'Enter')) {
    edit = (e.key === 'Tab' ? tabEdit : enterEdit)(language, text, at);
    ownStep = e.key === 'Tab';
  } else if (plain && !e.shiftKey && e.key === 'Backspace') edit = backspaceEdit(text, at);
  else if ((plain || altGr) && (PAIRS[e.key] || CLOSING.has(e.key) || QUOTES.has(e.key)) && language !== 'text')
    edit = pairEdit(text, at, e.key);
  if (!edit) return;
  e.preventDefault();
  e.stopPropagation();
  const base = $from.start();
  const tr = view.state.tr.insertText(edit.text, base + edit.from, base + edit.to);
  tr.setSelection(TextSelection.create(tr.doc, base + edit.cursor)).scrollIntoView();
  if (ownStep) closeHistory(tr); // history groups changes less than 500 ms apart
  view.dispatch(tr);
  if (ownStep) view.dispatch(closeHistory(view.state.tr));
}
