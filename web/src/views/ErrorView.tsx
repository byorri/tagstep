import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Block } from '../../../shared/document.ts';
import { APP_NAME } from '../../../shared/product.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { copyText } from '../lib/clipboard.ts';
import { fmtLong, fmtMoment } from '../lib/dates.ts';
import { textOf, unsentText } from '../lib/dayText.ts';
import { saveFile } from '../lib/download.ts';
import { notifySaved } from '../lib/events.ts';
import { type Draft, drafts } from '../local.ts';
import { type DaySync, openDays, syncOtherDrafts } from '../sync.ts';
import { ReportDialog } from './ReportDialog.tsx';

const RETRY_MS = 5000;

/**
 * Where the newest text is: on the server, there as a copy (another device was faster), only in this browser's storage,
 * only in this window, or unknown because the browser's storage cannot be read.
 */
type Where = 'server' | 'copy' | 'device' | 'window' | 'unknown';
type Found = { where: Where; draft?: Draft; days: number; savedAt: number | null };

/** The day this page speaks about: its own; without one, a day whose text would be lost with this window. */
function dayFor(date: string | undefined, whole: boolean | undefined): DaySync | undefined {
  const all = [...openDays];
  const own = all.findLast((d) => d.date === date);
  return date && !whole ? own : (all.findLast((d) => d.atRisk) ?? own);
}

/**
 * Stands in for a page that cannot be drawn (`date`: a day, `whole`: the whole app). It says what the server has and
 * what only this device has, and keeps sending: the page that did this is gone, the drafts it wrote are still there.
 */
export function ErrorView({ date, whole, onRetry }: { date?: string; whole?: boolean; onRetry: () => void }) {
  const [day] = useState(() => dayFor(date, whole));
  const [notice] = useState(day?.state.notice);
  const [found, setFound] = useState<Found | null>(null);
  const [done, setDone] = useState('');
  const [report, setReport] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const shown = day?.date ?? date;

  useEffect(() => title.current?.focus(), []);

  useEffect(() => {
    let alive = true;
    let busy = false;
    let waited = false;
    const look = async (): Promise<Found> => {
      const list = await drafts.all().catch(() => null);
      const waiting = list?.filter((d) => d.dirty) ?? [];
      const draft = list?.find((d) => d.date === shown);
      const conflict = day?.state.notice !== notice && day?.state.notice?.kind === 'konflikt';
      let where: Where = 'server';
      if (day?.atRisk) where = 'window';
      else if (draft?.dirty || (!date && waiting.length) || (whole && waiting.length)) where = 'device';
      else if (conflict || (list && day?.dirty && !draft)) where = 'copy';
      else if (!list && (!date || day?.dirty)) where = 'unknown';
      return {
        where,
        draft,
        days: waiting.length,
        // sent from its draft: the page's own state no longer hears of it
        savedAt: where === 'server' && (waited || day?.dirty) ? Date.now() : (day?.state.savedAt ?? null),
      };
    };
    const send = async () => {
      if (busy) return;
      busy = true;
      let now = await look();
      const waits = () => now.where === 'device' || now.where === 'window';
      if (alive) setFound((f) => (f?.where === now.where && !waits() ? f : now));
      if (waits()) {
        waited = true;
        await syncOtherDrafts(null);
        now = await look();
        if (!waits()) notifySaved();
        if (alive) setFound(now);
      }
      busy = false;
    };
    void send();
    const t = window.setInterval(send, RETRY_MS);
    window.addEventListener('online', send);
    return () => {
      alive = false;
      window.clearInterval(t);
      window.removeEventListener('online', send);
    };
  }, [day, notice, date, whole, shown]);

  const doc = (day?.doc ?? found?.draft?.doc ?? []) as Block[];
  const text = doc.length ? textOf(doc) : '';
  const waits = found?.where === 'window' || (found?.where === 'device' && !!found.draft?.dirty);
  const name = shown && fmtLong(shown);

  const copy = () =>
    copyText(text).then((ok) =>
      setDone(ok ? 'Kopiert.' : 'Kopieren hat nicht geklappt. Speichere den Text als Datei.'),
    );
  const save = () => {
    const file = `tagstep-${shown}.md`;
    saveFile(file, text, 'text/markdown');
    setDone(`Gespeichert: ${file}`);
  };

  return (
    <>
      <div className={whole ? 'lp-login__card lp-fail lp-fail--whole' : 'lp-fail'}>
        {whole && (
          <p className="lp-fail__brand">
            <img src="/icon-192.png" alt="" width={28} height={28} />
            {APP_NAME}
          </p>
        )}
        <h1 ref={title} tabIndex={-1}>
          {whole ? `${APP_NAME} lässt` : date ? 'Dieser Tag lässt' : 'Diese Ansicht lässt'} sich gerade nicht anzeigen
        </h1>
        <p>
          {whole
            ? 'Ein Fehler hat die ganze Oberfläche angehalten. Meist hilft es, die Seite neu zu laden.'
            : `In ${APP_NAME} ist ein Fehler aufgetreten. ${
                date
                  ? `Er betrifft nur die Ansicht von ${fmtLong(date)}. Die anderen Tage kannst du weiter öffnen.`
                  : 'Er betrifft nur diese Ansicht. Deine Tage kannst du weiter öffnen.'
              }`}
        </p>
        {found && <Where found={found} all={whole || !date} />}
        {waits && (
          <>
            <p>
              <b>Auf dem Server:</b> {onServer(day)}
            </p>
            <label className="lp-fail__text">
              <span>
                {/* "only" needs to know what the server has */}
                {day?.savedDoc ? 'Nur ' : 'Hier '}
                {found.where === 'window' ? 'in diesem Fenster' : 'auf diesem Gerät'}:{' '}
                {day?.savedDoc ? 'deine Änderung' : 'der ganze Text'} für {name}
              </span>
              <textarea
                name="ungesendet"
                readOnly
                rows={8}
                value={
                  unsentText(doc, (day?.savedDoc ?? null) as Block[] | null) ||
                  'Kein neuer Text: du hast etwas gelöscht, verschoben oder das Thema geändert.'
                }
              />
            </label>
          </>
        )}
        <div className="lp-fail__actions">
          {found?.where === 'window' ? (
            <Action icon="copy" primary onClick={copy}>
              Text kopieren
            </Action>
          ) : (
            <Action icon="reset" primary onClick={onRetry}>
              {whole ? 'Neu laden' : date ? 'Tag neu öffnen' : 'Ansicht neu öffnen'}
            </Action>
          )}
          {text && (!whole || waits) && (
            <Action icon="download" onClick={save}>
              {found?.where === 'window' ? 'Als Datei speichern' : 'Text herunterladen'}
            </Action>
          )}
          <Action icon="report" onClick={() => setReport(true)}>
            Fehlerbericht ansehen
          </Action>
        </div>
        {text && waits && <p className="lp-help">Kopie und Datei enthalten den ganzen Tag, nicht nur die Änderung.</p>}
        <p className="lp-help" role="status">
          {done}
        </p>
        {!whole && (
          <p className="lp-help">
            Passiert es wieder? Mit dem Fehlerbericht lässt sich die Ursache finden. Er enthält nichts aus deinen
            Mitschriften.
          </p>
        )}
      </div>
      {report && <ReportDialog onClose={() => setReport(false)} />}
    </>
  );
}

function Action(p: { icon: IconName; primary?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`lp-btn${p.primary ? ' lp-btn--primary' : ''}`} onClick={p.onClick}>
      <Icon name={p.icon} size={18} />
      {p.children}
    </button>
  );
}

const moment = (ms: number) => fmtMoment(new Date(ms).toISOString());

/** The state on the server while something newer waits here. */
function onServer(day?: DaySync): string {
  if (!day?.savedDoc) return 'nicht bekannt, weil beim Öffnen keine Verbindung bestand.';
  if (day.state.savedAt) return `der Stand von ${moment(day.state.savedAt)}, ohne die Änderung unten.`;
  return day.savedDoc.length ? 'der vorige Stand, ohne die Änderung unten.' : 'noch nichts für diesen Tag.';
}

function Where({ found: { where, days, savedAt }, all }: { found: Found; all: boolean }) {
  const [tone, icon, title, text]: [string, IconName, string, string] = {
    server: [
      'info',
      'check',
      all ? 'Alles ist gespeichert' : 'Dein Text ist gespeichert',
      all
        ? 'Es gibt keine ungesendeten Änderungen auf diesem Gerät.'
        : `Alles von diesem Tag liegt auf dem Server${savedAt ? `, zuletzt gespeichert ${moment(savedAt)}` : ''}.`,
    ],
    copy: [
      'warn',
      'history',
      'Deine Fassung liegt als Kopie auf dem Server',
      'Der Tag wurde inzwischen auf einem anderen Gerät geändert. Angezeigt wird der neuere Stand, deine Fassung findest du unter „Versionen“.',
    ],
    device: [
      'warn',
      'device',
      all && days > 1
        ? `Änderungen an ${days} Tagen liegen nur auf diesem Gerät`
        : 'Deine letzte Änderung liegt nur auf diesem Gerät',
      `Der Browser-Speicher hat sie, der Server noch nicht. ${APP_NAME} sendet sie, sobald er erreichbar ist.`,
    ],
    window: [
      'error',
      'warn',
      'Deine letzte Änderung ist noch nicht gespeichert',
      `Der Browser-Speicher nimmt nichts an, und der Server ist nicht erreichbar. ${APP_NAME} versucht es weiter. Kopiere den Text, bevor du die Seite schließt.`,
    ],
    unknown: [
      'warn',
      'warn',
      'Der Browser-Speicher lässt sich nicht lesen',
      'Ob auf diesem Gerät noch eine ungesendete Änderung liegt, lässt sich gerade nicht feststellen.',
    ],
  }[where] as [string, IconName, string, string];
  return (
    <div className="lp-banner lp-fail__where" data-tone={tone} data-where={where} role="status">
      <Icon name={icon} />
      <div>
        <b>{title}</b>
        <p>{text}</p>
      </div>
    </div>
  );
}
