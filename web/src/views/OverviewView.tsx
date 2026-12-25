import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { Icon } from '../components/Icon.tsx';
import {
  addDays,
  dayNum,
  fmtDate,
  fmtShort,
  isoWeek,
  localToday,
  mondayOf,
  monthName,
  weekdayName,
} from '../lib/dates.ts';
import { dayHref, printHref, weekHref } from '../lib/route.ts';
import { useWeek } from '../lib/week.ts';

type ArchiveDay = { date: string; titles: string[]; tags: string[]; blocks: number };
type ArchiveWeek = { key: string; label: string; monday: string; days: ArchiveDay[] };
type ArchiveMonth = { key: string; label: string; days: number; weeks: ArchiveWeek[] };

/** Months that start unfolded; older ones stay closed, so the archive stays short over the whole retraining. */
const OPEN_MONTHS = 2;

/** Days (newest first, as the server sends them) grouped into months and, inside, ISO weeks. */
function groupArchive(days: ArchiveDay[]): ArchiveMonth[] {
  const months: ArchiveMonth[] = [];
  for (const day of days) {
    const monthKey = day.date.slice(0, 7);
    let month = months.at(-1);
    if (month?.key !== monthKey) {
      month = { key: monthKey, label: `${monthName(day.date)} ${day.date.slice(0, 4)}`, days: 0, weeks: [] };
      months.push(month);
    }
    const { year, week } = isoWeek(day.date);
    const weekKey = `${year}-${week}`;
    let group = month.weeks.at(-1);
    if (group?.key !== weekKey) {
      group = { key: weekKey, label: `KW ${week}`, monday: mondayOf(day.date), days: [] };
      month.weeks.push(group);
    }
    group.days.push(day);
    month.days++;
  }
  return months;
}

export function OverviewView({ date }: { date?: string }) {
  const today = localToday();
  const anchor = date ?? today;
  const week = useWeek(anchor);
  const monday = mondayOf(anchor);
  const [archive, setArchive] = useState<ArchiveDay[] | null>(null);
  useEffect(() => {
    api<ArchiveDay[]>('/api/archive')
      .then(setArchive)
      .catch(() => setArchive([]));
  }, []);
  const months = groupArchive(archive ?? []);

  return (
    <div className="lp-page lp-page--wide">
      <div className="lp-weekhead">
        <a className="lp-iconbtn" href={weekHref(addDays(monday, -7))} aria-label="Vorherige Woche">
          <Icon name="left" />
        </a>
        <h1>
          KW {isoWeek(anchor).week}{' '}
          <span className="lp-muted">
            {fmtDate(monday)} bis {fmtDate(addDays(monday, 4))}
          </span>
        </h1>
        <a className="lp-iconbtn" href={weekHref(addDays(monday, 7))} aria-label="Nächste Woche">
          <Icon name="right" />
        </a>
        <a className="lp-btn lp-btn--ghost lp-weekhead__print" href={printHref(monday, addDays(monday, 6))}>
          <Icon name="print" size={18} /> Woche als PDF oder Markdown
        </a>
      </div>
      <ol className="lp-weekgrid">
        {(week?.days ?? []).slice(0, 5).map((d) => {
          const s = d.summary;
          return (
            <li key={d.date}>
              <a
                className={`lp-weekcard${d.date === today ? ' is-today' : ''}${s?.blocks ? '' : ' is-empty'}`}
                href={dayHref(d.date)}
              >
                <span className="lp-weekcard__date">
                  {weekdayName(d.date)} <strong>{dayNum(d.date)}.</strong>
                </span>
                {d.holiday && <span className="lp-pill lp-pill--holiday">{d.holiday}</span>}
                {s?.titles?.length ? (
                  <ul className="lp-weekcard__titles">
                    {[...new Set(s.titles)].slice(0, 5).map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                ) : (
                  <span className="lp-muted">{s?.blocks ? 'Notizen ohne Überschrift' : 'Noch nichts notiert'}</span>
                )}
                {!!s?.blocks && (
                  <span className="lp-weekcard__foot">
                    {!!s.questionsOpen && (
                      <span className="lp-pill lp-pill--frage">
                        {s.questionsOpen === 1 ? '1 offene Frage' : `${s.questionsOpen} offene Fragen`}
                      </span>
                    )}
                    {!!s.images && <span className="lp-muted">{s.images === 1 ? '1 Bild' : `${s.images} Bilder`}</span>}
                    {s.tags?.slice(0, 3).map((t) => (
                      <span key={t} className="lp-tagchip">
                        #{t}
                      </span>
                    ))}
                  </span>
                )}
              </a>
            </li>
          );
        })}
      </ol>

      <h2>Archiv</h2>
      {archive?.length === 0 && <p className="lp-empty">Noch keine Lerntage. Fang heute an.</p>}
      <div className="lp-archive">
        {months.map((month, i) => (
          <details key={month.key} className="lp-archive__month" open={i < OPEN_MONTHS}>
            <summary>
              {month.label} <span className="lp-muted">{month.days === 1 ? '1 Tag' : `${month.days} Tage`}</span>
            </summary>
            <div className="lp-archive__weeks">
              {month.weeks.map((group) => (
                <section key={group.key} aria-label={group.label}>
                  <h3>
                    <a href={weekHref(group.monday)}>{group.label}</a>
                  </h3>
                  <ul>
                    {group.days.map((d) => (
                      <li key={d.date}>
                        <a href={dayHref(d.date)}>
                          <span className="lp-archive__date">{fmtShort(d.date)}</span>
                          <span>{d.titles.length ? d.titles.slice(0, 3).join(', ') : 'Notizen'}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}
