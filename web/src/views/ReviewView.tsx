// Review with cards: the question first, the answer on request, then a self-rating.
// Order: not known, unsure, new, known. Not known and unsure come back once more in the same round.
import { useEffect, useRef, useState } from 'react';
import type { Block, CalloutKind, Inline } from '../../../shared/document.ts';
import { api } from '../api.ts';
import { Blocks, Inlines } from '../components/DocView.tsx';
import { KindIcon } from '../components/Icon.tsx';
import { fmtShort } from '../lib/dates.ts';
import { dayHref } from '../lib/route.ts';

type Rating = 'gewusst' | 'unsicher' | 'nicht';
type Card = {
  id: string;
  date: string;
  kind: CalloutKind;
  heading: string;
  prompt: Inline[];
  answer: Block[];
  rating: Rating | null;
};
type Filter = { art: 'frage' | 'merksatz' | 'beides'; thema: string; von: string; bis: string };

const ORDER: (Rating | null)[] = ['nicht', 'unsicher', null, 'gewusst'];
const RATE: { rating: Rating; label: string; key: string }[] = [
  { rating: 'gewusst', label: 'Gewusst', key: '1' },
  { rating: 'unsicher', label: 'Unsicher', key: '2' },
  { rating: 'nicht', label: 'Nicht gewusst', key: '3' },
];
const COUNT_LABEL: Record<string, string> = {
  nicht: 'nicht gewusst',
  unsicher: 'unsicher',
  neu: 'neu',
  gewusst: 'gewusst',
};

const query = (f: Filter) => {
  const p = new URLSearchParams({ art: f.art });
  if (f.thema) p.set('thema', f.thema);
  if (f.von && f.bis) {
    p.set('von', f.von);
    p.set('bis', f.bis);
  }
  return p.toString();
};

export function ReviewView() {
  const [filter, setFilter] = useState<Filter>({ art: 'frage', thema: '', von: '', bis: '' });
  const [tags, setTags] = useState<string[]>([]);
  const [cards, setCards] = useState<Card[] | null>(null);
  const [error, setError] = useState('');
  const [rateError, setRateError] = useState('');
  const [queue, setQueue] = useState<Card[] | null>(null); // a running round
  const [shown, setShown] = useState(false);
  const [done, setDone] = useState<Record<Rating, number>>({ gewusst: 0, unsicher: 0, nicht: 0 });
  const [again, setAgain] = useState<Set<string>>(new Set());

  useEffect(() => {
    api<{ tag: string }[]>('/api/tags')
      .then((t) => setTags(t.map((x) => x.tag)))
      .catch(() => {});
  }, []);
  useEffect(() => {
    // an answer for an older filter that arrives late must not replace the current cards
    let stale = false;
    setCards(null);
    setError('');
    api<Card[]>('/api/review?' + query(filter))
      .then((c) => !stale && setCards(c))
      .catch((e: Error) => !stale && setError(e.message));
    return () => {
      stale = true;
    };
  }, [filter]);

  const counts = { nicht: 0, unsicher: 0, neu: 0, gewusst: 0 };
  for (const c of cards ?? []) counts[c.rating ?? 'neu']++;

  const start = () => {
    const sorted = [...(cards ?? [])].sort((a, b) => ORDER.indexOf(a.rating) - ORDER.indexOf(b.rating));
    setQueue(sorted);
    setShown(false);
    setDone({ gewusst: 0, unsicher: 0, nicht: 0 });
    setAgain(new Set());
  };

  const current = queue?.[0];
  const saving = useRef(false);
  const rate = async (rating: Rating) => {
    if (!current || !queue || saving.current) return;
    // the card moves on only once the server has the rating; otherwise it stays and says so
    saving.current = true;
    try {
      await api(`/api/review/${encodeURIComponent(current.id)}`, { method: 'POST', json: { rating } });
      setRateError('');
    } catch (e) {
      setRateError(`Bewertung nicht gespeichert (${(e as Error).message}). Bitte noch einmal wählen.`);
      return;
    } finally {
      saving.current = false;
    }
    setCards((list) => list?.map((c) => (c.id === current.id ? { ...c, rating } : c)) ?? list);
    setDone((d) => ({ ...d, [rating]: d[rating] + 1 }));
    const rest = queue.slice(1);
    if (rating !== 'gewusst' && !again.has(current.id)) {
      setAgain((s) => new Set(s).add(current.id));
      rest.push({ ...current, rating });
    }
    setQueue(rest);
    setShown(false);
  };

  // keys while a card is open: space shows the answer, 1 to 3 rate it
  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
      // on a focused button or link, space and Enter do what that control says ("Runde beenden")
      const onControl = e.target instanceof HTMLElement && e.target.closest('button, a');
      if (onControl && (e.key === ' ' || e.key === 'Enter')) return;
      if (!shown && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        setShown(true);
      } else if (shown) {
        const r = RATE.find((x) => x.key === e.key);
        if (r) void rate(r.rating);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (queue && current) {
    const total = queue.length + done.gewusst + done.unsicher + done.nicht;
    const position = total - queue.length + 1;
    return (
      <div className="lp-page lp-review">
        <p className="lp-review__progress" aria-live="polite">
          Karte {position} von {total}
          <button type="button" className="lp-btn lp-btn--ghost lp-btn--small" onClick={() => setQueue(null)}>
            Runde beenden
          </button>
        </p>
        <article className="lp-reviewcard" data-kind={current.kind} aria-label="Karteikarte">
          <p className="lp-reviewcard__meta">
            <KindIcon kind={current.kind} /> {current.kind === 'frage' ? 'Frage' : 'Merksatz'}
            {current.heading && ` zu ${current.heading}`}, {fmtShort(current.date)}
          </p>
          <h1 className="lp-reviewcard__prompt">
            {current.kind === 'frage' ? (
              <Inlines content={current.prompt} />
            ) : (
              `Welcher Merksatz gehört zu ${current.heading || 'diesem Tag'}?`
            )}
          </h1>
          {shown ? (
            <>
              <div className="lp-reviewcard__answer">
                <Blocks doc={current.answer} />
              </div>
              {rateError && (
                <p className="lp-banner" data-tone="warn" role="alert">
                  {rateError}
                </p>
              )}
              <fieldset className="lp-reviewcard__rate">
                <legend className="lp-visually-hidden">Wie gut wusstest du es?</legend>
                {RATE.map((r) => (
                  <button
                    key={r.rating}
                    type="button"
                    className="lp-btn"
                    data-rating={r.rating}
                    onClick={() => void rate(r.rating)}
                  >
                    {r.label} <kbd>{r.key}</kbd>
                  </button>
                ))}
              </fieldset>
              <a className="lp-reviewcard__open" href={dayHref(current.date, current.id)}>
                Im Tag öffnen
              </a>
            </>
          ) : (
            <button type="button" className="lp-btn lp-btn--primary" onClick={() => setShown(true)} autoFocus>
              Antwort zeigen <kbd>Leertaste</kbd>
            </button>
          )}
        </article>
      </div>
    );
  }

  return (
    <div className="lp-page lp-review">
      <h1>Wiederholen</h1>
      {queue && (
        <p className="lp-banner" data-tone="info" role="status">
          Runde fertig: {done.gewusst} gewusst, {done.unsicher} unsicher, {done.nicht} nicht gewusst.
        </p>
      )}
      <section className="lp-card">
        <div className="lp-review__filters">
          <div className="lp-segment" role="radiogroup" aria-label="Karten">
            {(
              [
                ['frage', 'Fragen'],
                ['merksatz', 'Merksätze'],
                ['beides', 'Beides'],
              ] as const
            ).map(([v, l]) => (
              <label key={v}>
                <input
                  type="radio"
                  name="art"
                  checked={filter.art === v}
                  onChange={() => setFilter({ ...filter, art: v })}
                />
                {l}
              </label>
            ))}
          </div>
          <label>
            Thema{' '}
            <select name="thema" value={filter.thema} onChange={(e) => setFilter({ ...filter, thema: e.target.value })}>
              <option value="">alle</option>
              {tags.map((t) => (
                <option key={t} value={t}>
                  #{t}
                </option>
              ))}
            </select>
          </label>
          <label>
            Von{' '}
            <input
              name="von"
              type="date"
              value={filter.von}
              onChange={(e) => setFilter({ ...filter, von: e.target.value })}
            />
          </label>
          <label>
            Bis{' '}
            <input
              name="bis"
              type="date"
              value={filter.bis}
              onChange={(e) => setFilter({ ...filter, bis: e.target.value })}
            />
          </label>
        </div>
        {error && (
          <p className="lp-banner" data-tone="warn" role="alert">
            {error}
          </p>
        )}
        {cards && (
          <>
            <p>
              {cards.length
                ? `${cards.length} ${cards.length === 1 ? 'Karte' : 'Karten'}: ` +
                  Object.entries(counts)
                    .filter(([, n]) => n)
                    .map(([k, n]) => `${n} ${COUNT_LABEL[k]}`)
                    .join(', ')
                : 'Keine Karten für diese Auswahl.'}
            </p>
            <p className="lp-muted">
              Eine Frage wird zur Karte, sobald ihre Antwort eingerückt unter ihr steht (in der Zeile unter der Frage
              Tab drücken). Fragen ohne Antwort findest du unter Fragen und Merksätze.
            </p>
            <button type="button" className="lp-btn lp-btn--primary" onClick={start} disabled={!cards.length}>
              Runde starten
            </button>
          </>
        )}
      </section>
    </div>
  );
}
