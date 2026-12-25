// Markdown for the export and the version preview. Pure code, used by the server and the web app.

import { parseAnnotations } from './annotations.ts';
import { isIsoDate } from './calendar.ts';
import {
  aboutBlock,
  type Block,
  blockExcerpt,
  CALLOUT_LABELS,
  type CalloutKind,
  type Inline,
  inlineText,
  tableCells,
} from './document.ts';
import { APP_NAME } from './product.ts';

type FileUrl = (url: string) => string;

function mdInline(content: Inline[] | undefined, fileUrl: FileUrl = (u) => u): string {
  if (!Array.isArray(content)) return '';
  return content
    .map((c) => {
      if (c.type === 'link') {
        const href = c.href ?? '';
        return `[${mdInline(c.content, fileUrl)}](${href.startsWith('/files/') ? fileUrl(href) : href})`;
      }
      let t = c.text ?? '';
      if (!t) return '';
      const s = c.styles ?? {};
      if (s.code) return '`' + t + '`';
      if (s.bold) t = `**${t}**`;
      if (s.italic) t = `*${t}*`;
      if (s.strike) t = `~~${t}~~`;
      return t;
    })
    .join('');
}

/** marks a line of a code block, so the blank-line cleanup at the end leaves code exactly as written */
const CODE = '\u0000';

export type MarkdownOptions = {
  /** the whole day, where a question finds the block it was asked about; default: `doc` */
  root?: Block[];
  /** link to a picture with its markings drawn in (see markedPictureSvg), or null when there is none */
  markedPicture?: (b: Block) => string | null;
};

export function toMarkdown(doc: Block[], fileUrl: FileUrl = (u) => u, opts: MarkdownOptions = {}): string {
  const root = opts.root ?? doc;
  const lines: string[] = [];
  const md = (c: Inline[] | undefined) => mdInline(c, fileUrl);
  const emit = (b: Block, depth: number, num: { n: number }) => {
    const ind = '  '.repeat(depth);
    const content = Array.isArray(b.content) ? b.content : undefined;
    switch (b.type) {
      // Markdown has no columns: their blocks follow one another, left column first
      case 'columnList':
      case 'column': {
        const inner = { n: 0 };
        for (const c of b.children ?? []) emit(c, depth, inner);
        return;
      }
      case 'heading':
        lines.push('', '#'.repeat(Math.min(6, Number(b.props?.level ?? 1) + 1)) + ' ' + md(content), '');
        break;
      case 'bulletListItem':
        lines.push(`${ind}- ${md(content)}`);
        break;
      case 'numberedListItem':
        lines.push(`${ind}${++num.n}. ${md(content)}`);
        break;
      case 'checkListItem':
        lines.push(`${ind}- [${b.props?.checked ? 'x' : ' '}] ${md(content)}`);
        break;
      // the code it shows is in the code blocks around it; Markdown has no live preview
      case 'codePreview':
        lines.push('', `${ind}*Live-Vorschau des Codes in diesem Abschnitt*`, '');
        break;
      case 'codeBlock':
        lines.push(
          '',
          ind + '```' + String(b.props?.language ?? ''),
          ...inlineText(content)
            .split('\n')
            .map((l) => CODE + ind + l),
          ind + '```',
          '',
        );
        break;
      case 'image': {
        const cap = String(b.props?.caption ?? '') || String(b.props?.name ?? '') || 'Bild';
        lines.push('', `${ind}![${cap}](${fileUrl(String(b.props?.url ?? ''))})`);
        // Markdown has no drawing over a picture: the export names the markings and, where it can, adds a copy
        // with the markings drawn in; the original file stays as it is
        const marks = parseAnnotations(b.props?.annotations);
        if (marks) {
          const texts = marks.shapes.flatMap((m) => (m.text ? [`„${m.text}“`] : []));
          const count = marks.shapes.length === 1 ? '1 Markierung' : `${marks.shapes.length} Markierungen`;
          lines.push(ind, `${ind}*In ${APP_NAME} mit ${count}${texts.length ? `: ${texts.join(', ')}` : ''}*`);
          const marked = opts.markedPicture?.(b);
          if (marked) lines.push(ind, `${ind}![${cap} mit Markierungen](${marked})`);
        }
        lines.push('');
        break;
      }
      case 'file':
      case 'video':
      case 'audio': {
        const url = String(b.props?.url ?? '');
        const name = String(b.props?.name ?? '') || String(b.props?.caption ?? '') || 'Anhang';
        if (url) lines.push('', `${ind}[${name}](${url.startsWith('/files/') ? fileUrl(url) : url})`, '');
        break;
      }
      case 'table': {
        const rows = tableCells(b.content);
        if (rows.length) {
          lines.push('', ind + '| ' + rows[0].join(' | ') + ' |', ind + '|' + rows[0].map(() => ' --- |').join(''));
          for (const r of rows.slice(1)) lines.push(ind + '| ' + r.join(' | ') + ' |');
          lines.push('');
        }
        break;
      }
      case 'quote':
        lines.push(`${ind}> ${md(content)}`);
        break;
      case 'callout': {
        const k = String(b.props?.kind ?? 'merksatz') as CalloutKind;
        let label = CALLOUT_LABELS[k] ?? 'Hinweis';
        if (k === 'frage')
          label += `${b.props?.status === 'geklaert' ? ' (geklärt' : ` (offen${dueNote(b)}`}${aboutNote(root, b)})`;
        const src = String(b.props?.source ?? '');
        if (src) label += ` – ${src}`;
        lines.push('', `${ind}> **${label}:** ${md(content)}`);
        // the answer under a question (and anything else indented there) with the same rules as the day
        if (b.children?.length)
          for (const l of toMarkdown(b.children, fileUrl, { ...opts, root })
            .trimEnd()
            .split('\n'))
            lines.push(`${ind}>${l ? ' ' + l : ''}`);
        lines.push('');
        return;
      }
      default: {
        const t = md(content);
        lines.push(t ? ind + t : '');
      }
    }
    const childNum = { n: 0 };
    for (const c of b.children ?? []) emit(c, depth + 1, childNum);
  };
  const num = { n: 0 };
  for (const b of doc) {
    if (b.type !== 'numberedListItem') num.n = 0;
    emit(b, 0, num);
  }
  // at most one blank line in a row, outside code
  const out: string[] = [];
  for (const l of lines) {
    if (l.startsWith(CODE)) out.push(l.slice(1));
    else if (l !== '' || out[out.length - 1] !== '') out.push(l);
  }
  return out.join('\n').trim() + '\n';
}

/** ', zu: „…“' for a question that no longer stands right below the block it was asked about, else ''. */
export function aboutNote(root: Block[], b: Block): string {
  const a = aboutBlock(root, b.id);
  return a && !a.adjacent ? `, zu: „${blockExcerpt(a.block)}“` : '';
}

/** ', nachfragen am 16.12.2026' for an open question with a date, else ''. */
export function dueNote(b: Block): string {
  const d = b.props?.wiedervorlage;
  return isIsoDate(d) ? `, nachfragen am ${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '';
}
