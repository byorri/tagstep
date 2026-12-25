// Reading BlockNote documents: plain text for search, topics (#tags) and markers.
// Pure code without Node or browser APIs, used by the server and the web app.
import { annotationTexts } from './annotations.ts';
import { isIsoDate } from './calendar.ts';

export type Inline = {
  type: string;
  text?: string;
  href?: string;
  styles?: Record<string, unknown>;
  content?: Inline[];
};
export type Block = {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  content?: Inline[] | { type: 'tableContent'; rows: { cells: unknown[] }[] } | undefined;
  children?: Block[];
};

/**
 * Version of what a day document may hold. Raise it when a release adds content that an older app would
 * drop when it saves (0.4: image markings, Wiedervorlage; 0.5: columns; 0.6: live preview). The server only
 * takes whole days in this format.
 */
export const DOC_FORMAT = 4;

/** The live preview block (ADR 0006): no text of its own, only the height of its frame in CSS pixels. */
export const PREVIEW_HEIGHTS = [200, 320, 480] as const;
export const PREVIEW_HEIGHT = 320;
export const isPreviewHeight = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 120 && v <= 1200;

/** Columns side by side (ADR 0005): a columnList holds 2 to 4 columns, a column holds ordinary blocks. */
export const MAX_COLUMNS = 4;

/** The blocks of a day one below the other: columns give their blocks in reading order, left column first. */
export function withoutColumns(doc: Block[]): Block[] {
  return doc.flatMap((b) =>
    b.type === 'columnList'
      ? (b.children ?? []).flatMap((c) => withoutColumns(c.children ?? []))
      : [b.children?.length ? { ...b, children: withoutColumns(b.children) } : b],
  );
}

export const CALLOUT_KINDS = ['merksatz', 'tipp', 'fehler', 'frage', 'erklaerung', 'korrektur'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

export const CALLOUT_PLURALS: Record<CalloutKind, string> = {
  merksatz: 'Merksätze',
  tipp: 'Tipps',
  fehler: 'Fehler und Lösungen',
  frage: 'Fragen',
  erklaerung: 'Erklärungen',
  korrektur: 'Korrekturhinweise',
};

export const isCalloutKind = (kind: unknown): kind is CalloutKind =>
  (CALLOUT_KINDS as readonly unknown[]).includes(kind);

/** Search index kinds: plain blocks plus one per callout kind. */
export type EntryKind = 'text' | 'code' | 'bild' | CalloutKind;

/** Questions, key sentences, mistakes, tips … everything the learner marked, as opposed to plain notes. */
export const isMarkerKind = (kind: string): kind is CalloutKind => isCalloutKind(kind);

export const CALLOUT_LABELS: Record<CalloutKind, string> = {
  merksatz: 'Merksatz',
  tipp: 'Tipp',
  fehler: 'Fehler und Lösung',
  frage: 'Frage',
  erklaerung: 'Erklärung',
  korrektur: 'Korrekturhinweis',
};

export type IndexEntry = {
  id: string;
  ord: number;
  kind: EntryKind;
  status: string | null; // frage: offen | geklaert
  due: string | null; // frage: date to bring it up in class (props.wiedervorlage)
  heading: string; // nearest heading above (for context in results)
  anchor: string; // block to jump to: the block itself
  text: string;
  tags: string[];
  image: string | null;
};

export type TagSection = {
  tag: string;
  anchor: string;
  heading: string;
  excerpt: string;
  images: string[];
  ord: number;
};

export const TAG_RE = /(?:^|[\s(,;])#([\p{L}][\p{L}\p{N}_-]{0,48})/gu;

export function inlineText(content: Inline[] | undefined, opts: { skipCode?: boolean } = {}): string {
  if (!Array.isArray(content)) return '';
  let out = '';
  for (const c of content) {
    if (c.type === 'text') {
      if (opts.skipCode && c.styles?.code) out += ' ';
      else out += c.text ?? '';
    } else if (c.type === 'link') out += inlineText(c.content, opts);
    else if (typeof c.text === 'string') out += c.text;
  }
  return out;
}

/** the formatted content of each table cell, row by row */
export function tableInlines(content: Block['content']): Inline[][][] {
  if (!content || Array.isArray(content) || content.type !== 'tableContent') return [];
  return content.rows.map((r) =>
    r.cells.map((cell) =>
      Array.isArray(cell) ? (cell as Inline[]) : ((cell as { content?: Inline[] }).content ?? []),
    ),
  );
}

export function tableCells(content: Block['content']): string[][] {
  return tableInlines(content).map((r) => r.map((cell) => inlineText(cell)));
}

export function blockText(b: Block, opts: { skipCode?: boolean } = {}): string {
  if (b.type === 'image' || b.type === 'file' || b.type === 'video' || b.type === 'audio') {
    const marks = b.type === 'image' ? annotationTexts(b.props?.annotations) : [];
    return [b.props?.caption, b.props?.name, ...marks].filter((x) => typeof x === 'string' && x).join(' ');
  }
  if (b.type === 'table')
    return tableCells(b.content)
      .map((r) => r.join(' | '))
      .join('\n');
  if (b.type === 'codeBlock' && opts.skipCode) return '';
  return inlineText(Array.isArray(b.content) ? b.content : undefined, opts);
}

/** A short, recognisable excerpt of a block: what "Frage dazu" shows as the question's subject. */
export function blockExcerpt(b: Block, max = 80): string {
  let t: string;
  if (b.type === 'image') t = `Bild ${String(b.props?.caption || b.props?.name || '')}`;
  else if (b.type === 'codeBlock')
    t = `Code: ${
      blockText(b)
        .split('\n')
        .find((l) => l.trim()) ?? ''
    }`;
  else if (b.type === 'table') t = `Tabelle: ${tableCells(b.content)[0]?.join(', ') ?? ''}`;
  else t = blockText(b);
  t = t.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/**
 * The block a question was asked about (prop `about`, set by "Frage dazu"), wherever it now is in the day.
 * `adjacent`: it is the block right above the question, so the question needs no hint to it.
 */
export function aboutBlock(doc: Block[], questionId: string): { block: Block; adjacent: boolean } | null {
  let question: Block | undefined;
  let above: Block | undefined;
  const byId = new Map<string, Block>();
  const walk = (list: Block[]) =>
    list.forEach((b, i) => {
      byId.set(b.id, b);
      if (b.id === questionId) {
        question = b;
        above = list[i - 1];
      }
      if (b.children?.length) walk(b.children);
    });
  walk(doc);
  const id = question?.props?.about;
  const block = typeof id === 'string' && id ? byId.get(id) : undefined;
  return block ? { block, adjacent: above?.id === block.id } : null;
}

/** Heading text as a title: '#css Flexbox' becomes 'Flexbox'; a heading made only of tags keeps them. */
export function withoutTags(text: string): string {
  return text.replace(TAG_RE, '').trim() || text.trim();
}

export function extractTags(text: string): string[] {
  const set = new Set<string>();
  for (const m of text.matchAll(TAG_RE)) set.add(m[1].toLowerCase());
  return [...set];
}

function kindOf(b: Block): EntryKind {
  if (b.type === 'codeBlock') return 'code';
  if (b.type === 'image') return 'bild';
  if (b.type === 'callout' && isCalloutKind(b.props?.kind)) return b.props.kind;
  return 'text';
}

const dueDate = (v: unknown) => (isIsoDate(v) ? v : null);

/** Flattens a day document into search entries and topic sections. */
export function indexDocument(doc: Block[]): { entries: IndexEntry[]; sections: TagSection[] } {
  const entries: IndexEntry[] = [];
  const sections: TagSection[] = [];
  let ord = 0;
  // heading stack: tags of a heading apply until a heading of the same or higher level appears
  const stack: { level: number; text: string; id: string; tags: string[] }[] = [];
  const openSections = new Map<string, TagSection>();

  const closeTo = (level: number) => {
    for (let top = stack.at(-1); top && top.level >= level; top = stack.at(-1)) {
      stack.pop();
      for (const t of top.tags) openSections.delete(`${t}@${top.id}`);
    }
  };

  const visit = (b: Block, inherited: string[]) => {
    const text = blockText(b).trim();
    // captions and code often contain CSS ids like #box1, so only written text can set a topic
    const ownTags = ['image', 'file', 'video', 'audio', 'codeBlock'].includes(b.type)
      ? []
      : extractTags(blockText(b, { skipCode: true }));
    if (b.type === 'heading') {
      const level = Number(b.props?.level ?? 1);
      closeTo(level);
      stack.push({ level, text, id: b.id, tags: ownTags });
      for (const t of ownTags) {
        const s: TagSection = {
          tag: t,
          anchor: b.id,
          heading: withoutTags(text),
          excerpt: '',
          images: [],
          ord,
        };
        sections.push(s);
        openSections.set(t + '@' + b.id, s);
      }
    }
    const headingTags = stack.flatMap((h) => h.tags);
    const tags = [...new Set([...headingTags, ...inherited, ...ownTags])];
    const heading = stack.length ? stack[stack.length - 1].text.replace(TAG_RE, '').trim() : '';
    const image = b.type === 'image' && typeof b.props?.url === 'string' ? (b.props.url as string) : null;
    if (text || image) {
      entries.push({
        id: b.id,
        ord: ord++,
        kind: kindOf(b),
        status: b.type === 'callout' && b.props?.kind === 'frage' ? String(b.props?.status ?? 'offen') : null,
        due: b.type === 'callout' && b.props?.kind === 'frage' ? dueDate(b.props?.wiedervorlage) : null,
        heading,
        anchor: b.id,
        text,
        tags,
        image,
      });
    }
    if (b.type !== 'heading') {
      for (const s of openSections.values()) {
        if (text && s.excerpt.length < 280)
          s.excerpt = (s.excerpt ? s.excerpt + ' ' : '') + text.slice(0, 280 - s.excerpt.length);
        if (image && s.images.length < 4) s.images.push(image);
      }
      for (const t of ownTags) {
        if (!headingTags.includes(t) && !inherited.includes(t)) {
          sections.push({
            tag: t,
            anchor: b.id,
            heading,
            excerpt: text.slice(0, 280),
            images: image ? [image] : [],
            ord,
          });
        }
      }
    }
    for (const c of b.children ?? []) visit(c, [...inherited, ...ownTags]);
  };

  for (const b of doc) visit(b, []);
  return { entries, sections };
}

/** Headings of a day; for notes without headings, the start of the first text, so the week still says what the day was about. */
/** The day's own lines: the top level and what stands in columns, also in columns indented below a block. */
function lines(blocks: Block[], top = true): Block[] {
  return blocks.flatMap((b) =>
    b.type === 'columnList'
      ? (b.children ?? []).flatMap((c) => lines(c.children ?? []))
      : [...(top ? [b] : []), ...lines(b.children ?? [], false)],
  );
}

export function documentTitles(day: Block[]): string[] {
  const doc = lines(day);
  const titles = doc
    .filter((b) => b.type === 'heading')
    .map((b) => blockText(b).replace(TAG_RE, '').trim())
    .filter(Boolean)
    .slice(0, 8);
  if (titles.length) return titles;
  const first = doc.find((b) => !['image', 'file', 'codeBlock', 'table'].includes(b.type) && blockText(b).trim());
  if (!first) return [];
  const t = blockText(first).replace(TAG_RE, '').replace(/\s+/g, ' ').trim();
  return t ? [t.length > 60 ? t.slice(0, 59).trimEnd() + '…' : t] : [];
}
