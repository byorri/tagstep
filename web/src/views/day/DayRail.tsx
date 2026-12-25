import { useMemo } from 'react';
import { type Block, type CalloutKind, extractTags, inlineText, withoutTags } from '../../../../shared/document.ts';
import { Icon, KindIcon } from '../../components/Icon.tsx';
import { entryKindLabel } from '../../lib/labels.ts';
import { dayHref, topicHref } from '../../lib/route.ts';

type OutlineItem = { id: string; label: string; level: number };
type MarkerItem = { id: string; label: string; kind: CalloutKind; status: string };

const NO_TAG_BLOCKS = new Set(['codeBlock', 'image', 'file']);

/** Headings, marked blocks and topics of one day, read from the editor document. */
function summarize(doc: Block[]) {
  const outline: OutlineItem[] = [];
  const markers: MarkerItem[] = [];
  const tags = new Set<string>();
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      const text = inlineText(b.content as never);
      // inline code often holds CSS ids like #box1: shown in the labels, but never a topic
      const written = inlineText(b.content as never, { skipCode: true });
      if (!NO_TAG_BLOCKS.has(b.type)) for (const t of extractTags(written)) tags.add(t);
      if (b.type === 'heading' && text.trim()) {
        outline.push({ id: b.id, label: withoutTags(text), level: Number(b.props?.level ?? 1) });
      }
      if (b.type === 'callout') {
        markers.push({
          id: b.id,
          label: text || '(leer)',
          kind: b.props?.kind as CalloutKind,
          status: String(b.props?.status ?? ''),
        });
      }
      if (b.children?.length) walk(b.children);
    }
  };
  walk(doc);
  return { outline, markers, tags: [...tags] };
}

export function DayRail({ doc, date, onClose }: { doc: Block[]; date: string; onClose?: () => void }) {
  const { outline, markers, tags } = useMemo(() => summarize(doc), [doc]);

  const go = (id: string) => {
    location.hash = dayHref(date, id);
    onClose?.();
  };

  return (
    <aside className="lp-rail" aria-label="Gliederung des Tages">
      {onClose && (
        <button type="button" className="lp-iconbtn lp-rail__close" onClick={onClose} aria-label="Gliederung schließen">
          <Icon name="close" />
        </button>
      )}
      <h2>Gliederung</h2>
      {outline.length ? (
        <ul className="lp-outline">
          {outline.map((o) => (
            <li key={o.id} data-level={o.level}>
              <button type="button" onClick={() => go(o.id)}>
                {o.label}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="lp-muted">Überschriften erscheinen hier als Sprungmarken.</p>
      )}
      <h2>Markiert</h2>
      {markers.length ? (
        <ul className="lp-railmarks">
          {markers.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                className={`lp-railmark${m.status === 'geklaert' ? ' is-done' : ''}`}
                data-kind={m.kind}
                onClick={() => go(m.id)}
              >
                <KindIcon kind={m.kind} size={16} />
                <span>
                  <span className="lp-railmark__kind">{entryKindLabel(m.kind, m.status)}</span>
                  <span className="lp-railmark__text">{m.label}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="lp-muted">Fragen, Merksätze, Fehler und Tipps dieses Tages stehen hier.</p>
      )}
      <h2>Themen</h2>
      {tags.length ? (
        <p className="lp-tags">
          {tags.map((t) => (
            <a key={t} className="lp-tagchip" href={topicHref(t)}>
              #{t}
            </a>
          ))}
        </p>
      ) : (
        <p className="lp-muted">Schreib #thema in eine Überschrift, dann gehört der ganze Abschnitt zu diesem Thema.</p>
      )}
    </aside>
  );
}
