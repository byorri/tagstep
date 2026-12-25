// Print view for a day, a week or a range: the browser prints it or saves it as PDF ("Als PDF speichern").
import { useEffect, useState } from 'react';
import type { Block } from '../../../shared/document.ts';
import { APP_NAME } from '../../../shared/product.ts';
import { api } from '../api.ts';
import { Blocks, isEmptyDoc } from '../components/DocView.tsx';
import { Icon } from '../components/Icon.tsx';
import { fmtDate, fmtLong, isoWeek } from '../lib/dates.ts';
import { dayHref, printHref } from '../lib/route.ts';

type PrintDay = { date: string; doc: Block[]; meta: { modul?: string } };

export const printName = (from: string, to: string) => (from === to ? `tagstep-${from}` : `tagstep-${from}_bis_${to}`); // same names as the Markdown ZIP

export function PrintView({ from, to }: { from: string; to: string }) {
  const [days, setDays] = useState<PrintDay[] | null>(null);
  const [error, setError] = useState('');
  const [range, setRange] = useState({ from, to });

  useEffect(() => {
    setDays(null);
    setError('');
    api<PrintDay[]>(`/api/days?von=${from}&bis=${to}`)
      .then((d) => setDays(d.filter((x) => !isEmptyDoc(x.doc))))
      .catch((e: Error) => setError(e.message));
  }, [from, to]);

  // the browser takes the document title as the file name of the PDF
  useEffect(() => {
    const before = document.title;
    document.title = printName(from, to);
    return () => {
      document.title = before;
    };
  }, [from, to]);

  // print once all images are there, otherwise the PDF shows empty frames
  const print = async () => {
    await Promise.all(
      [...document.querySelectorAll<HTMLImageElement>('.lp-print img')].map((img) => img.decode().catch(() => {})),
    );
    window.print();
  };

  const week = isoWeek(from);
  const title =
    from === to
      ? fmtLong(from)
      : `${fmtDate(from)} bis ${fmtDate(to)}${isoWeek(to).week === week.week && isoWeek(to).year === week.year ? ` (KW ${week.week})` : ''}`;
  const valid = range.from && range.to && range.from <= range.to;

  return (
    <div className="lp-print">
      <form
        className="lp-print__bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) location.hash = printHref(range.from, range.to);
        }}
      >
        <a className="lp-btn lp-btn--ghost" href={dayHref(from)}>
          <Icon name="left" size={18} /> Zurück
        </a>
        <label>
          Von{' '}
          <input
            name="von"
            type="date"
            value={range.from}
            onChange={(e) => setRange({ ...range, from: e.target.value })}
          />
        </label>
        <label>
          Bis{' '}
          <input name="bis" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
        </label>
        <button type="submit" className="lp-btn" disabled={!valid}>
          Anzeigen
        </button>
        <span className="lp-print__spacer" />
        <a className="lp-btn" href={`/api/export.zip?von=${from}&bis=${to}`}>
          <Icon name="download" size={18} /> Markdown mit Bildern (ZIP)
        </a>
        <button type="button" className="lp-btn lp-btn--primary" onClick={print} disabled={!days?.length}>
          Drucken oder als PDF speichern
        </button>
      </form>

      <header className="lp-print__head">
        <p>{APP_NAME} – Lerntagebuch</p>
        <h1>{title}</h1>
      </header>

      {error && (
        <p className="lp-banner" data-tone="warn" role="alert">
          {error}. Die Druckansicht braucht eine Verbindung zum Server.
        </p>
      )}
      {!days && !error && <p aria-busy="true">Lädt …</p>}
      {days && !days.length && <p>In diesem Zeitraum gibt es keine Mitschrift.</p>}
      {days?.map((d) => (
        <article key={d.date} className="lp-print__day">
          <h1>{fmtLong(d.date)}</h1>
          <p className="lp-print__meta">
            KW {isoWeek(d.date).week}
            {d.meta.modul ? `, ${d.meta.modul}` : ''}
          </p>
          <Blocks doc={d.doc} />
        </article>
      ))}
    </div>
  );
}
