import { useCallback, useEffect, useRef, useState } from 'react';
import { CALLOUT_PLURALS, type CalloutKind } from '../../../shared/document.ts';
import { api } from '../api.ts';
import { KindIcon } from '../components/Icon.tsx';
import { fmtShort, isoWeek, localToday, nextLessonDay } from '../lib/dates.ts';
import { daysOff } from '../lib/daysOff.ts';
import { notifySaved } from '../lib/events.ts';
import { dayHref } from '../lib/route.ts';

type Item = {
  date: string;
  id: string;
  kind: CalloutKind;
  status: string | null;
  due: string | null;
  heading: string;
  text: string;
  /** what a question was asked about ("Frage dazu") */
  about?: string;
};

const TABS: { id: string; kind: CalloutKind; status?: string; label: string; empty: string }[] = [
  {
    id: 'faellig',
    kind: 'frage',
    status: 'faellig',
    label: 'Zum Nachfragen',
    empty: 'Heute ist keine Frage zum Nachfragen fällig.',
  },
  {
    id: 'offen',
    kind: 'frage',
    status: 'offen',
    label: 'Offene Fragen',
    empty: 'Keine offenen Fragen. Eine Frage legst du im Editor mit „Frage“ oder /frage an.',
  },
  {
    id: 'geklaert',
    kind: 'frage',
    status: 'geklaert',
    label: 'Geklärte Fragen',
    empty: 'Noch keine geklärten Fragen.',
  },
  { id: 'merksatz', kind: 'merksatz', label: CALLOUT_PLURALS.merksatz, empty: 'Noch keine Merksätze.' },
  { id: 'fehler', kind: 'fehler', label: CALLOUT_PLURALS.fehler, empty: 'Noch keine Fehler notiert.' },
  { id: 'tipp', kind: 'tipp', label: CALLOUT_PLURALS.tipp, empty: 'Noch keine Tipps.' },
  { id: 'erklaerung', kind: 'erklaerung', label: CALLOUT_PLURALS.erklaerung, empty: 'Noch keine Erklärungen.' },
  { id: 'korrektur', kind: 'korrektur', label: CALLOUT_PLURALS.korrektur, empty: 'Keine Korrekturhinweise.' },
];

export function MarkersView({ kind }: { kind?: string }) {
  const tab = TABS.find((t) => t.id === kind) ?? TABS[0];
  const [data, setData] = useState<{ total: number; items: Item[] } | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState('');

  // a list that answers after the user switched tabs (e.g. the reload after "Als geklärt markieren") is dropped
  const shownTab = useRef(tab.id);
  shownTab.current = tab.id;
  const load = useCallback(() => {
    const params = new URLSearchParams({ kind: tab.kind });
    if (tab.status) params.set('status', tab.status);
    const show = (d: { total: number; items: Item[] }) => shownTab.current === tab.id && setData(d);
    api<{ total: number; items: Item[] }>(`/api/markers?${params}`)
      .then(show)
      .catch(() => show({ total: 0, items: [] }));
  }, [tab]);
  useEffect(() => {
    setData(null);
    load();
  }, [load]);
  // the tab counts follow every reload of the list (after a question changed its status)
  // biome-ignore lint/correctness/useExhaustiveDependencies: data is the trigger, not an input
  useEffect(() => {
    Promise.all(
      TABS.map((t) =>
        api<{ total: number }>(`/api/markers?kind=${t.kind}${t.status ? '&status=' + t.status : ''}`)
          .then((r) => [t.id, r.total] as const)
          .catch(() => [t.id, 0] as const),
      ),
    ).then((e) => setCounts(Object.fromEntries(e)));
  }, [data]);

  const change = async (it: Item, json: { status?: string; wiedervorlage?: string }, done: string) => {
    try {
      await api(`/api/days/${it.date}/blocks/${encodeURIComponent(it.id)}`, { method: 'PATCH', json });
      setMsg(done);
      notifySaved();
      load();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const toggle = (it: Item) =>
    it.status === 'geklaert'
      ? change(it, { status: 'offen' }, 'Wieder geöffnet.')
      : change(it, { status: 'geklaert' }, 'Als geklärt markiert.');
  const postpone = (it: Item) => {
    const to = nextLessonDay(localToday(), daysOff());
    return change(it, { wiedervorlage: to }, `Verschoben auf ${fmtShort(to)}`);
  };

  return (
    <div className="lp-page">
      <h1>Fragen und Merksätze</h1>
      <nav className="lp-tabs" aria-label="Art">
        {TABS.map((t) => (
          <a
            key={t.id}
            href={'#/fragen/' + t.id}
            className="lp-tab"
            data-kind={t.kind}
            aria-current={t.id === tab.id ? 'page' : undefined}
          >
            <KindIcon kind={t.kind} size={16} />
            {t.label}
            {counts[t.id] != null && <span className="lp-count">{counts[t.id]}</span>}
          </a>
        ))}
      </nav>
      <p className="lp-visually-hidden" role="status" aria-live="polite">
        {msg}
      </p>
      {data?.items.length === 0 && <p className="lp-empty">{tab.empty}</p>}
      <ul className="lp-markers">
        {data?.items.map((it) => (
          <li
            key={it.date + it.id}
            className={`lp-marker${it.status === 'geklaert' ? ' is-done' : ''}`}
            data-kind={it.kind}
          >
            <a href={dayHref(it.date, it.id)} className="lp-marker__link">
              <span className="lp-hit__date">
                {fmtShort(it.date)} KW {isoWeek(it.date).week}
                {it.heading ? `, ${it.heading}` : ''}
              </span>
              <span className="lp-marker__text">{it.text || '(leer)'}</span>
              {it.about && <span className="lp-marker__about">zu: {it.about}</span>}
              {it.due && it.status !== 'geklaert' && (
                <span className="lp-marker__due">
                  {it.due === localToday()
                    ? 'Heute nachfragen'
                    : `${it.due < localToday() ? 'Fällig seit' : 'Nachfragen am'} ${fmtShort(it.due)}`}
                </span>
              )}
            </a>
            {it.kind === 'frage' && (
              <span className="lp-marker__actions">
                {tab.id === 'faellig' && (
                  <button type="button" className="lp-btn lp-btn--small lp-btn--ghost" onClick={() => postpone(it)}>
                    Auf nächsten Unterrichtstag
                  </button>
                )}
                <button type="button" className="lp-btn lp-btn--small" onClick={() => toggle(it)}>
                  {it.status === 'geklaert' ? 'Wieder öffnen' : 'Als geklärt markieren'}
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
