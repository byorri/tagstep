import { useEffect, useState } from 'react';
import { APP_NAME } from '../../../shared/product.ts';
import { Icon } from '../components/Icon.tsx';
import { addDays, dayNum, fmtDayMonth, isoWeek, localToday, mondayOf, weekdayShort } from '../lib/dates.ts';
import { dayHref, type Route, weekHref } from '../lib/route.ts';
import { useWeek } from '../lib/week.ts';

const NAV = [
  { view: 'uebersicht', href: '#/uebersicht', label: 'Wochen und Archiv', icon: 'week' },
  { view: 'suche', href: '#/suche', label: 'Suche', icon: 'search' },
  { view: 'themen', href: '#/themen', label: 'Themen', icon: 'tag' },
  { view: 'fragen', href: '#/fragen', label: 'Fragen und Merksätze', icon: 'question' },
  { view: 'wiederholen', href: '#/wiederholen', label: 'Wiederholen', icon: 'cards' },
  { view: 'einstellungen', href: '#/einstellungen', label: 'Einstellungen', icon: 'settings' },
] as const;

export function Sidebar({
  route,
  onClose,
  onSearch,
  onHelp,
  narrow,
  updateDot,
}: {
  route: Route;
  onClose: () => void;
  onSearch: () => void;
  onHelp: () => void;
  narrow: boolean;
  /** a new version is ready to look at (Einstellungen → Version und Updates) */
  updateDot?: boolean;
}) {
  const today = localToday();
  const current = route.view === 'tag' ? route.date : today;
  const [anchor, setAnchor] = useState(current);
  useEffect(() => setAnchor(current), [current]);
  const week = useWeek(anchor);
  const kw = isoWeek(anchor);

  return (
    <nav className="lp-side" aria-label="Hauptnavigation">
      <div className="lp-side__head">
        <a className="lp-brand" href={dayHref(today)}>
          <img src="/icon-192.png" alt="" width={28} height={28} />
          {APP_NAME}
        </a>
        <button
          type="button"
          className="lp-iconbtn"
          onClick={onClose}
          aria-label={narrow ? 'Menü schließen' : 'Seitenleiste einklappen (Strg+<)'}
          title={narrow ? 'Menü schließen' : 'Seitenleiste einklappen (Strg+<)'}
        >
          <Icon name={narrow ? 'close' : 'sidebar'} />
        </button>
      </div>

      <button type="button" className="lp-searchbox" onClick={onSearch}>
        <Icon name="search" size={18} />
        <span>Suchen …</span>
        <kbd>Strg K</kbd>
      </button>

      <section className="lp-week" aria-label={`Kalenderwoche ${kw.week}`}>
        <div className="lp-week__head">
          <button
            type="button"
            className="lp-iconbtn lp-iconbtn--sm"
            onClick={() => setAnchor(addDays(mondayOf(anchor), -7))}
            aria-label="Vorherige Woche"
          >
            <Icon name="left" size={18} />
          </button>
          <a href={weekHref(mondayOf(anchor))} className="lp-week__title">
            KW {kw.week}{' '}
            <span>
              {fmtDayMonth(mondayOf(anchor))}–{fmtDayMonth(addDays(mondayOf(anchor), 4))}
            </span>
          </a>
          <button
            type="button"
            className="lp-iconbtn lp-iconbtn--sm"
            onClick={() => setAnchor(addDays(mondayOf(anchor), 7))}
            aria-label="Nächste Woche"
          >
            <Icon name="right" size={18} />
          </button>
        </div>
        <ol className="lp-week__days">
          {(
            week?.days ??
            Array.from({ length: 7 }, (_, i) => ({ date: addDays(mondayOf(anchor), i), holiday: null, summary: null }))
          ).map((d, i) => {
            const weekend = i >= 5;
            if (weekend && !d.summary?.blocks && d.date !== current) return null;
            const active = route.view === 'tag' && d.date === route.date;
            const s = d.summary;
            return (
              <li key={d.date}>
                <a
                  href={dayHref(d.date)}
                  className={`lp-wday${d.date === today ? ' is-today' : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  <span className="lp-wday__date">
                    <span className="lp-wday__wd">{weekdayShort(d.date)}</span>
                    <span className="lp-wday__num">{dayNum(d.date)}</span>
                  </span>
                  <span className="lp-wday__body">
                    {d.holiday ? (
                      <span className="lp-wday__holiday">{d.holiday}</span>
                    ) : s?.titles?.length ? (
                      <span className="lp-wday__title">{s.titles.slice(0, 2).join(', ')}</span>
                    ) : s?.blocks ? (
                      <span className="lp-wday__title is-muted">Notizen</span>
                    ) : (
                      <span className="lp-wday__title is-muted">{d.date === today ? 'Heute, noch leer' : 'leer'}</span>
                    )}
                    {!!s?.questionsOpen && <span className="lp-pill lp-pill--frage">{s.questionsOpen} offen</span>}
                  </span>
                </a>
              </li>
            );
          })}
        </ol>
        <label className="lp-jump">
          <span>Zu Datum</span>
          <input
            name="datum"
            type="date"
            value={current}
            onChange={(e) => {
              if (e.target.value) location.hash = dayHref(e.target.value);
            }}
          />
        </label>
      </section>

      <ul className="lp-nav">
        {current !== today && (
          <li>
            <a href={dayHref(today)}>
              <Icon name="today" />
              Heute
            </a>
          </li>
        )}
        {NAV.map((n) => (
          <li key={n.view}>
            <a href={n.href} aria-current={route.view === n.view ? 'page' : undefined}>
              <Icon name={n.icon} />
              {n.label}
              {n.view === 'einstellungen' && updateDot && (
                <>
                  <span className="lp-dot lp-dot--update" aria-hidden="true" />
                  <span className="lp-visually-hidden">, Update verfügbar</span>
                </>
              )}
            </a>
          </li>
        ))}
      </ul>
      <button type="button" className="lp-side__help" onClick={onHelp}>
        <Icon name="help" size={18} /> Tastenkürzel und Hilfe <kbd>?</kbd>
      </button>
    </nav>
  );
}
