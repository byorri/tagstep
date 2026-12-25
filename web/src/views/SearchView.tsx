import { useEffect, useRef, useState } from 'react';
import { CALLOUT_KINDS, CALLOUT_PLURALS } from '../../../shared/document.ts';
import { api } from '../api.ts';
import { type Hit, HitLink } from '../components/SearchHit.tsx';
import { addDays, localToday, mondayOf } from '../lib/dates.ts';

type Results = { total: number; results: Hit[] };

const KIND_FILTERS: [value: string, label: string][] = [
  ['', 'Alles'],
  ['marker', 'Alle Markierungen'],
  ...CALLOUT_KINDS.map((kind): [string, string] => [kind, CALLOUT_PLURALS[kind]]),
  ['code', 'Code'],
  ['bild', 'Bilder'],
  ['text', 'Text'],
];
const PAGE_SIZE = 30;
const TYPING_PAUSE_MS = 200;

function searchParams(q: string, kind: string, tag: string, range: string): URLSearchParams {
  const params = new URLSearchParams({ q, limit: String(PAGE_SIZE) });
  if (kind) params.set('kind', kind);
  if (tag) params.set('tag', tag);
  const today = localToday();
  if (range === 'woche') params.set('from', mondayOf(today));
  if (range === '30') params.set('from', addDays(today, -30));
  if (range === '90') params.set('from', addDays(today, -90));
  return params;
}

export function SearchView({ initial }: { initial?: string }) {
  const [q, setQ] = useState(initial ?? '');
  const [kind, setKind] = useState('');
  const [range, setRange] = useState('');
  const [tag, setTag] = useState('');
  const [tags, setTags] = useState<{ tag: string }[]>([]);
  const [res, setRes] = useState<Results | null>(null);
  const [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    api<{ tag: string }[]>('/api/tags')
      .then(setTags)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      if (!q.trim() && !kind && !tag) {
        setRes(null);
        return;
      }
      history.replaceState(null, '', '#/suche' + (q ? '?q=' + encodeURIComponent(q) : ''));
      api<Results>(`/api/search?${searchParams(q, kind, tag, range)}`)
        .then((r) => {
          setRes(r);
          setErr('');
        })
        .catch((e) => setErr((e as Error).message));
    }, TYPING_PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [q, kind, range, tag]);

  const more = async () => {
    if (!res) return;
    const params = searchParams(q, kind, tag, range);
    params.set('offset', String(res.results.length));
    const r = await api<Results>(`/api/search?${params}`);
    setRes({ total: r.total, results: [...res.results, ...r.results] });
  };

  return (
    <div className="lp-page">
      <h1>Suche</h1>
      <div className="lp-searchbar">
        <label className="lp-visually-hidden" htmlFor="lp-q">
          Suchbegriff
        </label>
        <input
          id="lp-q"
          ref={input}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Begriff, Wortteil, Code, Bildbeschreibung …"
          autoComplete="off"
        />
      </div>
      <div className="lp-filters">
        <label>
          <span>Art</span>
          <select name="art" value={kind} onChange={(e) => setKind(e.target.value)}>
            {KIND_FILTERS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Zeitraum</span>
          <select name="zeitraum" value={range} onChange={(e) => setRange(e.target.value)}>
            <option value="">Gesamte Zeit</option>
            <option value="woche">Diese Woche</option>
            <option value="30">Letzte 30 Tage</option>
            <option value="90">Letzte 90 Tage</option>
          </select>
        </label>
        <label>
          <span>Thema</span>
          <select name="thema" value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">Alle Themen</option>
            {tags.map((t) => (
              <option key={t.tag} value={t.tag}>
                #{t.tag}
              </option>
            ))}
          </select>
        </label>
      </div>
      {err && (
        <p className="lp-banner" data-tone="warn" role="alert">
          {err}
        </p>
      )}
      <p className="lp-muted" role="status" aria-live="polite">
        {res
          ? res.total === 1
            ? '1 Treffer'
            : `${res.total} Treffer`
          : 'Tipp: Wortteile genügen, „zifit“ findet „Spezifität“. Groß- und Kleinschreibung und Umlaute sind egal.'}
      </p>
      {res && (
        <ol className="lp-hits">
          {res.results.map((h) => (
            <li key={h.date + h.id}>
              <HitLink hit={h} />
            </li>
          ))}
        </ol>
      )}
      {res && res.results.length < res.total && (
        <button type="button" className="lp-btn" onClick={more}>
          Weitere Treffer laden
        </button>
      )}
    </div>
  );
}
