// Read-only rendering of a day document as plain semantic HTML: for printing and the review cards.
import type { CSSProperties, ReactNode } from 'react';
import {
  type Block,
  CALLOUT_LABELS,
  type Inline,
  inlineText,
  isCalloutKind,
  PREVIEW_HEIGHT,
  tableInlines,
} from '../../../shared/document.ts';
import { aboutNote, dueNote } from '../../../shared/markdown.ts';
import { sectionOf } from '../../../shared/playground.ts';
import { staticDocument } from '../playground/PreviewFrame.tsx';
import { KindIcon } from './Icon.tsx';
import { MarkOverlay } from './Marks.tsx';

// the server already cleans links on save; this keeps a forgotten case from becoming a script link
// ('//host' is another site, not a path here)
const safeHref = (href: string | undefined) => (href && /^(https?:|mailto:|\/(?!\/)|#)/i.test(href) ? href : undefined);

export function Inlines({ content }: { content: Inline[] | undefined }) {
  if (!Array.isArray(content)) return null;
  return content.map((c, i) => {
    const key = i;
    if (c.type === 'link')
      return (
        <a key={key} href={safeHref(c.href)}>
          <Inlines content={c.content} />
        </a>
      );
    const s = c.styles ?? {};
    let node: ReactNode = c.text ?? '';
    if (s.code) node = <code>{node}</code>;
    if (s.bold) node = <strong>{node}</strong>;
    if (s.italic) node = <em>{node}</em>;
    if (s.underline) node = <u>{node}</u>;
    if (s.strike) node = <s>{node}</s>;
    return <span key={key}>{node}</span>;
  });
}

const LIST = { bulletListItem: 'ul', numberedListItem: 'ol', checkListItem: 'ul' } as const;
type ListType = keyof typeof LIST;
const isList = (t: string): t is ListType => t in LIST;

function One({ b, root }: { b: Block; root: Block[] }) {
  const content = Array.isArray(b.content) ? b.content : undefined;
  // blocks indented under this one (any block can have them)
  const children = b.children?.length ? <Blocks doc={b.children} root={root} /> : null;
  switch (b.type) {
    case 'heading': {
      const level = Math.min(4, Number(b.props?.level ?? 1)) + 1; // the day title is the h1
      const H = `h${level}` as 'h2';
      return (
        <>
          <H>
            <Inlines content={content} />
          </H>
          {children}
        </>
      );
    }
    case 'columnList': {
      const columns = b.children ?? [];
      // the shares are data of the day, like in the editor (columns.ts)
      const grid = { '--lp-columns': columns.map((c) => `minmax(0, ${Number(c.props?.width) || 1}fr)`).join(' ') };
      return (
        <div className="lp-doc__columns" style={grid as CSSProperties}>
          {columns.map((c) => (
            <div key={c.id} className="lp-doc__column">
              <Blocks doc={c.children ?? []} root={root} />
            </div>
          ))}
        </div>
      );
    }
    case 'codeBlock':
      return (
        <>
          <pre className="lp-doc__code" data-language={String(b.props?.language ?? '')}>
            <code>{inlineText(content)}</code>
          </pre>
          {children && <div className="lp-doc__nested">{children}</div>}
        </>
      );
    case 'codePreview': {
      // the result without JavaScript, from the same section as in the editor; scripts never run in a printout
      const sources = sectionOf(root, b.id)?.sources ?? [];
      const height = { '--lp-preview-height': `${Number(b.props?.height) || PREVIEW_HEIGHT}px` };
      return (
        <>
          {sources.length > 0 && (
            <figure className="lp-doc__preview" style={height as CSSProperties}>
              <iframe title="Live-Vorschau" sandbox="" srcDoc={staticDocument(sources)} referrerPolicy="no-referrer" />
              <figcaption>Live-Vorschau (ohne JavaScript)</figcaption>
            </figure>
          )}
          {children && <div className="lp-doc__nested">{children}</div>}
        </>
      );
    }
    case 'image': {
      const caption = String(b.props?.caption ?? '');
      return (
        <>
          <figure className="lp-doc__figure">
            <div className="lp-marked">
              <img src={String(b.props?.url ?? '')} alt={caption || String(b.props?.name ?? 'Bild')} />
              <MarkOverlay value={b.props?.annotations} />
            </div>
            {caption && <figcaption>{caption}</figcaption>}
          </figure>
          {children && <div className="lp-doc__nested">{children}</div>}
        </>
      );
    }
    case 'file':
    case 'video':
    case 'audio': {
      const name = String(b.props?.name ?? '') || String(b.props?.caption ?? '') || 'Anhang';
      return (
        <>
          <p className="lp-doc__file">
            Anhang: <a href={safeHref(String(b.props?.url ?? ''))}>{name}</a>
          </p>
          {children && <div className="lp-doc__nested">{children}</div>}
        </>
      );
    }
    case 'table': {
      const rows = tableInlines(b.content);
      return (
        <>
          <table className="lp-doc__table">
            <tbody>
              {rows.map((r, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows have no ids and never reorder here
                <tr key={i}>
                  {r.map((cell, j) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: as above
                    <td key={j}>
                      <Inlines content={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {children && <div className="lp-doc__nested">{children}</div>}
        </>
      );
    }
    case 'quote':
      return (
        <blockquote>
          <Inlines content={content} />
          {children}
        </blockquote>
      );
    case 'callout': {
      const kind = isCalloutKind(b.props?.kind) ? b.props.kind : 'merksatz';
      let label = CALLOUT_LABELS[kind];
      if (kind === 'frage')
        label += `${b.props?.status === 'geklaert' ? ', geklärt' : `, offen${dueNote(b)}`}${aboutNote(root, b)}`;
      const source = String(b.props?.source ?? '');
      return (
        <aside className="lp-doc__callout" data-kind={kind}>
          <p className="lp-doc__label">
            <KindIcon kind={kind} /> {label}
            {source && <span className="lp-doc__source"> – {source}</span>}
          </p>
          <p>
            <Inlines content={content} />
          </p>
          {children}
        </aside>
      );
    }
    default: {
      const text = inlineText(content);
      return (
        <>
          {text ? (
            <p>
              <Inlines content={content} />
            </p>
          ) : (
            children === null && <p className="lp-doc__empty" />
          )}
          {children && <div className="lp-doc__nested">{children}</div>}
        </>
      );
    }
  }
}

function ListItem({ b, root }: { b: Block; root: Block[] }) {
  const content = Array.isArray(b.content) ? b.content : undefined;
  return (
    <li data-checked={b.type === 'checkListItem' ? String(Boolean(b.props?.checked)) : undefined}>
      {b.type === 'checkListItem' && (b.props?.checked ? '☑ ' : '☐ ')}
      <Inlines content={content} />
      {b.children?.length ? <Blocks doc={b.children} root={root} /> : null}
    </li>
  );
}

/** Blocks in order; neighbouring list items of one kind become one list. */
/** `root`: the whole day, where a question finds the block it was asked about */
export function Blocks({ doc, root = doc }: { doc: Block[]; root?: Block[] }) {
  const out: ReactNode[] = [];
  for (let i = 0; i < doc.length; ) {
    const b = doc[i];
    if (isList(b.type)) {
      const type = b.type;
      const items: Block[] = [];
      while (i < doc.length && doc[i].type === type) items.push(doc[i++]);
      const L = LIST[type];
      out.push(
        <L key={items[0].id} className={type === 'checkListItem' ? 'lp-doc__checklist' : undefined}>
          {items.map((it) => (
            <ListItem key={it.id} b={it} root={root} />
          ))}
        </L>,
      );
    } else {
      out.push(<One key={b.id} b={b} root={root} />);
      i++;
    }
  }
  return out;
}

/** True when a document holds nothing worth printing (only empty paragraphs). */
export const isEmptyDoc = (doc: Block[]) =>
  doc.every(
    (b) =>
      b.type === 'paragraph' &&
      !inlineText(Array.isArray(b.content) ? b.content : undefined).trim() &&
      !b.children?.length,
  );
