import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api.ts';
import { Icon } from '../../components/Icon.tsx';
import { type BackupWarning, backupWarning } from '../../lib/backupWarning.ts';
import { fmtMoment, localToday } from '../../lib/dates.ts';
import type { Status } from '../settings/BackupSettings.tsx';

const HIDDEN_KEY = 'lp-sicherung-ausgeblendet';
/** The server looks after its backups once an hour. */
const LOOK_AGAIN_MS = 10 * 60_000;
/** Known from the last day opened, so the head of the next one does not change after it is drawn. */
let known: BackupWarning | null = null;

// hidden until tomorrow, but not from something worse
const hiddenToday = (w: BackupWarning) => localStorage.getItem(HIDDEN_KEY) === `${localToday()} ${w.kind}`;

/** Beside the save state of the notes: the backup needs a look. Not there as long as it works. */
export function BackupHint() {
  const [warning, setWarning] = useState(known);
  const [open, setOpen] = useState(false);
  const [run, setRun] = useState<'' | 'runs' | 'failed' | 'done'>('');
  const [, redraw] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const look = useCallback(async () => {
    known = backupWarning(await api<Status>('/api/status'));
    setWarning(known);
    return known;
  }, []);

  useEffect(() => {
    // without a connection the hint stays as it is
    const again = () => void look().catch(() => {});
    again();
    const t = window.setInterval(again, LOOK_AGAIN_MS);
    window.addEventListener('focus', again);
    window.addEventListener('online', again);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('focus', again);
      window.removeEventListener('online', again);
    };
  }, [look]);

  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open]);

  const close = () => {
    setOpen(false);
    setRun('');
  };
  const backupNow = async () => {
    if (run === 'runs') return;
    setRun('runs');
    try {
      await api('/api/backups/run', { method: 'POST' });
      setRun((await look()) ? 'failed' : 'done');
    } catch {
      setRun('failed');
    }
  };

  const done = run === 'done';
  if (!done && (!warning || hiddenToday(warning))) return null;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: closes the panel for keys and focus inside it, no control itself
    <div
      className="lp-backuphint"
      ref={box}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.stopPropagation(); // Escape also ends the focus mode
        close();
        button.current?.focus();
      }}
      onBlur={(e) => {
        // focus went elsewhere on this page (not: to another window)
        if (document.hasFocus() && !box.current?.contains(e.relatedTarget)) close();
      }}
    >
      {!done && (
        <button
          type="button"
          ref={button}
          className="lp-backuphint__btn"
          data-kind={warning?.kind}
          aria-expanded={open}
          onClick={() => (open ? close() : setOpen(true))}
        >
          <Icon name="warn" size={16} />
          {warning?.label}
        </button>
      )}
      {open && (
        <div className="lp-backuphint__panel" role="dialog" aria-label="Sicherung" tabIndex={-1} ref={panel}>
          {done || !warning ? (
            <>
              <b className="lp-backuphint__done">
                <Icon name="check" />
                Alle Sicherungen sind aktuell
              </b>
              <p role="status">Der Hinweis verschwindet jetzt.</p>
              <div className="lp-backuphint__actions">
                <button type="button" className="lp-btn" onClick={close}>
                  Schließen
                </button>
              </div>
            </>
          ) : (
            <>
              <b>{warning.title}</b>
              <p>
                {warning.target && (
                  <>
                    Der Ordner <code>{warning.target}</code>{' '}
                  </>
                )}
                {warning.reason}
                {warning.lastOk && ` Zuletzt gelungen: ${fmtMoment(warning.lastOk)}.`}
              </p>
              <p className="lp-help">{warning.calm}</p>
              <p role="status" className="lp-backuphint__failed">
                {run === 'failed' && 'Das hat noch nicht geklappt.'}
              </p>
              <div className="lp-backuphint__actions">
                <button type="button" className="lp-btn lp-btn--primary" onClick={backupNow}>
                  {run === 'runs' ? 'Sichert …' : 'Jetzt sichern'}
                </button>
                <a className="lp-btn" href="#/einstellungen">
                  Einstellungen
                </a>
                <button
                  type="button"
                  className="lp-btn lp-btn--ghost"
                  onClick={() => {
                    localStorage.setItem(HIDDEN_KEY, `${localToday()} ${warning.kind}`);
                    close();
                    redraw((n) => n + 1);
                  }}
                >
                  Bis morgen ausblenden
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
