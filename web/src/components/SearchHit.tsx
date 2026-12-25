import type { EntryKind } from '../../../shared/document.ts';
import { splitSnippet } from '../../../shared/highlight.ts';
import { fmtShort, isoWeek } from '../lib/dates.ts';
import { entryKindLabel } from '../lib/labels.ts';
import { dayHref } from '../lib/route.ts';

export type Hit = {
  date: string;
  id: string;
  kind: EntryKind;
  status: string | null;
  heading: string;
  tags: string[];
  image: string | null;
  snippet: string;
};

export function Snippet({ text }: { text: string }) {
  return (
    <>
      {splitSnippet(text).map((part, i) =>
        // parts have no identity of their own; their position is stable for a given snippet
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        part.highlighted ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>,
      )}
    </>
  );
}

export function HitLink({ hit }: { hit: Hit }) {
  return (
    <a className="lp-hit" data-kind={hit.kind} href={dayHref(hit.date, hit.id)}>
      <span className="lp-hit__meta">
        <span className="lp-hit__date">
          {fmtShort(hit.date)} KW {isoWeek(hit.date).week}
        </span>
        <span className="lp-kind" data-kind={hit.kind}>
          {entryKindLabel(hit.kind, hit.status)}
        </span>
        {hit.heading && <span className="lp-hit__heading">{hit.heading}</span>}
      </span>
      <span className="lp-hit__text">
        {hit.image && <img src={hit.image} alt="" loading="lazy" width={96} height={64} />}
        <span className={hit.kind === 'code' ? 'lp-mono' : undefined}>
          <Snippet text={hit.snippet} />
        </span>
      </span>
    </a>
  );
}
