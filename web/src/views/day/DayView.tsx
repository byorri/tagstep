import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.ts';
import { Icon } from '../../components/Icon.tsx';
import { StableLabel } from '../../components/StableLabel.tsx';
import type { LpEditor } from '../../editor/schema.tsx';
import { fmtDate, fmtLong, holidayName, isoWeek, localToday, nextWorkday, weekdayName } from '../../lib/dates.ts';
import { SAVED_EVENT } from '../../lib/events.ts';
import { useMedia } from '../../lib/hooks.ts';
import { dayHref, printHref, weekHref } from '../../lib/route.ts';
import { VersionsDialog } from '../VersionsDialog.tsx';
import { BackupHint } from './BackupHint.tsx';
import { DayEditor } from './DayEditor.tsx';
import { DayRail } from './DayRail.tsx';
import { SaveStatus } from './SaveStatus.tsx';
import { useDaySync } from './useDaySync.ts';

const MAX_MODUL_LENGTH = 120;
const FOCUS_LABELS = ['Fokus', 'Fokus beenden'];

export function DayView({
  date,
  block,
  focus,
  onFocusMode,
}: {
  date: string;
  block?: string;
  focus: boolean;
  onFocusMode: (on: boolean) => void;
}) {
  const editorRef = useRef<LpEditor | null>(null);
  const { state, initialDoc, doc, meta, onEditorChange, changeMeta, syncRef } = useDaySync(date, editorRef);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  // the rail sits beside the text only where both fit; otherwise it opens over the page on request
  const roomy = useMedia('(min-width: 1200px)');
  const phone = useMedia('(max-width: 520px)');
  const holiday = holidayName(date);
  const showRail = !focus && (roomy || railOpen);
  const dueCount = useDueQuestions(date === localToday());

  return (
    <div className={`lp-day${showRail && roomy ? ' with-rail' : ''}`}>
      <div className="lp-day__main">
        <header className="lp-dayhead">
          <div className="lp-dayhead__date">
            <a className="lp-iconbtn" href={dayHref(nextWorkday(date, -1))} aria-label="Vorheriger Unterrichtstag">
              <Icon name="left" />
            </a>
            <div className="lp-dayhead__titles">
              <h1>{phone ? `${weekdayName(date)}, ${fmtDate(date)}` : fmtLong(date)}</h1>
              <p className="lp-dayhead__sub">
                <a href={weekHref(date)}>KW {isoWeek(date).week}</a>
                {holiday && <span className="lp-pill lp-pill--holiday">Feiertag: {holiday}</span>}
                <label className="lp-modul">
                  <span className="lp-visually-hidden">Modul oder Thema des Tages</span>
                  <input
                    name="modul"
                    value={meta.modul ?? ''}
                    onChange={(e) =>
                      changeMeta({ ...meta, modul: e.target.value.slice(0, MAX_MODUL_LENGTH) || undefined })
                    }
                    placeholder="Modul oder Thema (optional)"
                    title={meta.modul}
                    disabled={!initialDoc}
                  />
                </label>
              </p>
            </div>
            <a className="lp-iconbtn" href={dayHref(nextWorkday(date, 1))} aria-label="Nächster Unterrichtstag">
              <Icon name="right" />
            </a>
          </div>
          <div className="lp-dayhead__tools">
            <SaveStatus state={state} />
            {!focus && <BackupHint />}
            {!roomy && !focus && (
              <button
                type="button"
                className="lp-btn lp-btn--ghost"
                onClick={() => setRailOpen((open) => !open)}
                aria-expanded={railOpen}
                aria-label="Gliederung"
                title="Gliederung"
              >
                <Icon name="outline" size={18} />
                <span className="lp-btn__label">Gliederung</span>
              </button>
            )}
            <button
              type="button"
              className="lp-btn lp-btn--ghost"
              onClick={() => setVersionsOpen(true)}
              aria-label="Versionen"
              title="Versionen"
            >
              <Icon name="history" size={18} />
              <span className="lp-btn__label">Versionen</span>
            </button>
            <a
              className="lp-btn lp-btn--ghost"
              href={printHref(date)}
              // the print page reads the server copy, so what was just typed is saved first
              onClick={(e) => {
                e.preventDefault();
                void syncRef.current
                  ?.flush()
                  .catch(() => {})
                  .finally(() => {
                    location.hash = printHref(date);
                  });
              }}
              aria-label="Drucken oder PDF"
              title="Drucken oder PDF"
            >
              <Icon name="print" size={18} />
              <span className="lp-btn__label">PDF</span>
            </a>
            <button
              type="button"
              className="lp-btn lp-btn--ghost lp-dayhead__focus"
              onClick={() => onFocusMode(!focus)}
              aria-pressed={focus}
              title="Fokusmodus (Strg+Umschalt+F)"
            >
              <Icon name="focus" size={18} />{' '}
              <StableLabel text={focus ? 'Fokus beenden' : 'Fokus'} options={FOCUS_LABELS} />
            </button>
          </div>
        </header>

        {state.notice && (
          <div className="lp-banner" data-tone={state.notice.kind === 'konflikt' ? 'warn' : 'info'} role="status">
            <span>{state.notice.text}</span>
            {state.notice.kind === 'konflikt' && (
              <button type="button" className="lp-btn lp-btn--small" onClick={() => setVersionsOpen(true)}>
                Versionen öffnen
              </button>
            )}
            <button
              type="button"
              className="lp-iconbtn lp-iconbtn--sm"
              onClick={() => syncRef.current?.clearNotice()}
              aria-label="Hinweis schließen"
            >
              <Icon name="close" size={18} />
            </button>
          </div>
        )}
        {dueCount > 0 && (
          <p className="lp-banner" data-tone="info">
            <a href="#/fragen/faellig">
              {dueCount === 1 ? '1 Frage' : `${dueCount} Fragen`} zum Nachfragen im Unterricht
            </a>
          </p>
        )}
        {/* a real risk of losing text: worth a line of its own, the only state change that may move the page */}
        {state.onDevice === 'abgelehnt' && (
          <div className="lp-banner" data-tone="warn" role="alert">
            Nicht auf diesem Gerät gespeichert: Der Browser-Speicher nimmt gerade nichts an (voll oder gesperrt). Den
            Tab erst schließen, wenn wieder „Gespeichert“ steht.
          </div>
        )}
        {state.status === 'fehler' && state.error && (
          <div className="lp-banner" data-tone="warn" role="alert">
            {state.error}.{' '}
            {state.onDevice === 'ja'
              ? 'Dein Text ist auf diesem Gerät gespeichert und wird erneut gesendet.'
              : 'Es wird erneut versucht.'}
          </div>
        )}

        {initialDoc ? (
          <DayEditor initial={initialDoc} editorRef={editorRef} onChange={onEditorChange} block={block} />
        ) : (
          <div className="lp-editorcard lp-editor-loading" aria-busy="true">
            Lädt …
          </div>
        )}
      </div>

      {showRail && (
        <>
          {!roomy && <div className="lp-scrim lp-scrim--rail" onClick={() => setRailOpen(false)} aria-hidden="true" />}
          <DayRail doc={doc} date={date} onClose={roomy ? undefined : () => setRailOpen(false)} />
        </>
      )}
      {versionsOpen && (
        <VersionsDialog
          date={date}
          onClose={() => setVersionsOpen(false)}
          beforeRestore={async () => {
            await syncRef.current?.flush();
            return syncRef.current?.revision ?? 0;
          }}
          afterRestore={() => void syncRef.current?.poll()}
        />
      )}
    </div>
  );
}

/** Open questions due today or earlier; asked only on today's page, where they matter in class. */
function useDueQuestions(isToday: boolean): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    setCount(0);
    if (!isToday) return;
    let alive = true;
    const load = () =>
      api<{ total: number }>('/api/markers?kind=frage&status=faellig')
        .then((r) => alive && setCount(r.total))
        // offline the hint is left out; it comes back with the connection
        .catch(() => alive && setCount(0));
    void load();
    // a saved date or an answered question changes the count; so does coming back online
    window.addEventListener(SAVED_EVENT, load);
    window.addEventListener('online', load);
    return () => {
      alive = false;
      window.removeEventListener(SAVED_EVENT, load);
      window.removeEventListener('online', load);
    };
  }, [isToday]);
  return count;
}
