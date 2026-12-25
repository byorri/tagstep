import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { fmtShort, isoWeek } from '../lib/dates.ts';
import { dayHref } from '../lib/route.ts';

type TagRow = { tag: string; sections: number; days: number; lastDate: string };
type Section = { date: string; anchor: string; heading: string; excerpt: string; images: string[] };

export function TopicsView({ tag }: { tag?: string }) {
  return tag ? <TopicDetail tag={tag} /> : <TopicList />;
}

function TopicList() {
  const [rows, setRows] = useState<TagRow[] | null>(null);
  const [filter, setFilter] = useState('');
  const [order, setOrder] = useState<'zuletzt' | 'abc' | 'umfang'>('zuletzt');
  useEffect(() => {
    api<TagRow[]>('/api/tags')
      .then(setRows)
      .catch(() => setRows([]));
  }, []);
  const list = (rows ?? [])
    .filter((r) => r.tag.includes(filter.toLowerCase().replace(/^#/, '')))
    .sort((a, b) =>
      order === 'abc'
        ? a.tag.localeCompare(b.tag, 'de')
        : order === 'umfang'
          ? b.sections - a.sections
          : b.lastDate.localeCompare(a.lastDate),
    );
  return (
    <div className="lp-page">
      <h1>Themen</h1>
      <p className="lp-muted">
        Ein Thema entsteht, sobald du <code>#name</code> schreibst. In einer Überschrift gilt es für den ganzen
        Abschnitt darunter, sonst nur für den Absatz.
      </p>
      {rows && rows.length > 0 && (
        <div className="lp-filters">
          <label>
            <span>Filtern</span>
            <input
              name="filter"
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="z. B. css"
            />
          </label>
          <label>
            <span>Sortierung</span>
            <select name="sortierung" value={order} onChange={(e) => setOrder(e.target.value as typeof order)}>
              <option value="zuletzt">Zuletzt bearbeitet</option>
              <option value="abc">Alphabetisch</option>
              <option value="umfang">Meiste Abschnitte</option>
            </select>
          </label>
        </div>
      )}
      {rows?.length === 0 && (
        <p className="lp-empty">Noch keine Themen. Schreib zum Beispiel „Flexbox #css“ als Überschrift.</p>
      )}
      <ul className="lp-topiclist">
        {list.map((r) => (
          <li key={r.tag}>
            <a href={'#/themen/' + encodeURIComponent(r.tag)}>
              <span className="lp-topiclist__tag">#{r.tag}</span>
              <span className="lp-muted">
                {r.sections} {r.sections === 1 ? 'Abschnitt' : 'Abschnitte'} an {r.days}{' '}
                {r.days === 1 ? 'Tag' : 'Tagen'}, zuletzt {fmtShort(r.lastDate)}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TopicDetail({ tag }: { tag: string }) {
  const [data, setData] = useState<{ total: number; sections: Section[] } | null>(null);
  useEffect(() => {
    let stale = false; // a late answer for the previous topic must not replace this one
    setData(null);
    api<{ total: number; sections: Section[] }>('/api/tags/' + encodeURIComponent(tag))
      .then((d) => !stale && setData(d))
      .catch(() => !stale && setData({ total: 0, sections: [] }));
    return () => {
      stale = true;
    };
  }, [tag]);
  const more = async () => {
    if (!data) return;
    const r = await api<{ total: number; sections: Section[] }>(
      `/api/tags/${encodeURIComponent(tag)}?offset=${data.sections.length}`,
    );
    setData({ total: r.total, sections: [...data.sections, ...r.sections] });
  };
  return (
    <div className="lp-page">
      <p>
        <a href="#/themen">Alle Themen</a>
      </p>
      <h1>#{tag}</h1>
      <p className="lp-muted">
        {data ? `${data.total} ${data.total === 1 ? 'Abschnitt' : 'Abschnitte'}, neueste zuerst. ` : ''}
        <a href={`#/suche?q=${encodeURIComponent(tag)}`}>Auch im Volltext suchen</a>
      </p>
      <ol className="lp-sections">
        {data?.sections.map((s) => (
          <li key={s.date + s.anchor}>
            <a className="lp-section" href={dayHref(s.date, s.anchor)}>
              <span className="lp-hit__date">
                {fmtShort(s.date)} KW {isoWeek(s.date).week}
              </span>
              <strong>{s.heading || 'Absatz'}</strong>
              <span className="lp-section__excerpt">{s.excerpt}</span>
              {s.images.length > 0 && (
                <span className="lp-section__imgs">
                  {s.images.slice(0, 4).map((src) => (
                    <img key={src} src={src} alt="" loading="lazy" width={144} height={72} />
                  ))}
                </span>
              )}
            </a>
          </li>
        ))}
      </ol>
      {data && data.sections.length < data.total && (
        <button type="button" className="lp-btn" onClick={more}>
          Weitere laden
        </button>
      )}
    </div>
  );
}
