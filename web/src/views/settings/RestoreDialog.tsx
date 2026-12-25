import { useEffect, useRef, useState } from 'react';
import { APP_NAME } from '../../../../shared/product.ts';
import { ApiError, api } from '../../api.ts';
import { fmtDate, fmtMoment } from '../../lib/dates.ts';
import { syncOtherDrafts } from '../../sync.ts';

type SnapshotKind = 'automatisch' | 'vor-update' | 'vor-wiederherstellung';
type Source = {
  kind: SnapshotKind | 'datei' | 'rueckgaengig';
  at: string | null;
  version?: string;
  deployment?: string;
  target?: string;
};
export type RestoreRecord = {
  at: string;
  source: Source;
  safetyCopy: string;
  days: number;
  versions: number;
  files: number;
  filesCopied: number;
  missingFiles: number;
};
type Snapshot = {
  name: string;
  kind: SnapshotKind;
  version?: string;
  at: string | null;
  size: number;
  days: number | null;
  problems: string[];
  missingFiles: number;
};
type RestoreState = { busy: boolean; last: RestoreRecord | null };
type Sources = { local: Snapshot[]; targets: { path: string; snapshots: Snapshot[]; error?: string }[] };
type Plan = {
  id: string;
  source: Source;
  problems: string[];
  missingFiles: number;
  missingExamples: string[];
  externalImages: number;
  content: {
    days: number;
    firstDay: string | null;
    lastDay: string | null;
    lastChange: string | null;
    versions: number;
    files: number;
    questions: number;
    keySentences: number;
  } | null;
  current: { days: number; newer: number; lastChange: string | null };
};

const DEPLOYMENT: Record<string, string> = { windows: 'Windows-App', docker: 'Docker', local: 'Entwicklungskopie' };
const KIND: Record<string, string> = {
  automatisch: 'automatisch',
  'vor-wiederherstellung': 'vor einer Wiederherstellung',
  rueckgaengig: 'Rückgängig machen',
};
const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const mb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;

const kindLabel = (kind: string, version?: string) =>
  kind === 'vor-update' ? `vor dem Update${version ? ` auf ${version}` : ''}` : (KIND[kind] ?? kind);

/** "der Sicherungsdatei vom 12.02.2027, 08:00" and the like, for the settings page and the result */
export function sourceLabel(s: Source): string {
  if (s.kind === 'datei') return `einer Sicherungsdatei${s.at ? ` vom ${fmtMoment(s.at)}` : ''}`;
  if (s.kind === 'rueckgaengig') return 'dem Stand vor der letzten Wiederherstellung';
  return `der Sicherung ${fmtMoment(s.at)} (${kindLabel(s.kind, s.version)}${s.target ? `, ${s.target}` : ''})`;
}

/** A local or external snapshot, as a choice; damaged ones cannot be picked, incomplete ones say so. */
function SnapshotChoice({
  s,
  list,
  value,
  checked,
  onPick,
}: {
  s: Snapshot;
  /** the snapshots shown with it: two from the same minute get their seconds, so they can be told apart */
  list: Snapshot[];
  value: string;
  checked: boolean;
  onPick: () => void;
}) {
  const broken = s.problems.length > 0;
  const when = fmtMoment(s.at);
  const twin = list.some((o) => o !== s && fmtMoment(o.at) === when);
  return (
    <label className="lp-snap" data-broken={broken ? 'true' : undefined}>
      <input type="radio" name="quelle" value={value} checked={checked} onChange={onPick} disabled={broken} />
      <span className="lp-snap__when">
        {when}
        {twin && s.at && `:${String(new Date(s.at).getSeconds()).padStart(2, '0')}`}
      </span>
      <span className="lp-snap__kind">{kindLabel(s.kind, s.version)}</span>
      {broken ? (
        <span className="lp-snap__flag" data-tone="error">
          Beschädigt: {s.problems[0]}
        </span>
      ) : s.missingFiles ? (
        <span className="lp-snap__flag" data-tone="warn">
          Unvollständig: {n(s.missingFiles, 'Bild fehlt', 'Bilder fehlen')}
        </span>
      ) : (
        <span className="lp-snap__flag">{s.days === null ? '' : n(s.days, 'Tag', 'Tage')}</span>
      )}
    </label>
  );
}

const SHOWN = 4;

type Step = 'quelle' | 'pruefung' | 'bestaetigen' | 'laeuft' | 'ergebnis' | 'unklar';

/**
 * Restore in four steps (ADR 0010): pick a source, see what the check found (nothing changed yet), confirm with the
 * password, see the result with the way back. mode "undo" is that way back on its own, also from the settings page
 * long after this dialog was closed: the server keeps what it needs.
 */
export function RestoreDialog({
  mode,
  last,
  pendingDrafts,
  onClose,
}: {
  mode: 'restore' | 'undo';
  last: RestoreRecord | null;
  pendingDrafts: number;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<Step>(mode === 'undo' ? 'bestaetigen' : 'quelle');
  const [undo, setUndo] = useState(mode === 'undo');
  const [sources, setSources] = useState<Sources | null>(null);
  const [pick, setPick] = useState<string>('');
  const [file, setFile] = useState<File | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [incompleteOk, setIncompleteOk] = useState(false);
  const [password, setPassword] = useState('');
  const [result, setResult] = useState<RestoreRecord | null>(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState('');
  const restored = useRef(false);

  useEffect(() => {
    ref.current?.showModal();
    if (mode === 'restore')
      api<Sources>('/api/restore/sources')
        .then((s) => {
          setSources(s);
          const first = s.local.find((x) => !x.problems.length);
          // a choice made while the list was still loading stays
          if (first) setPick((p) => p || `lokal|${first.name}`);
        })
        .catch((e) => setError((e as Error).message));
  }, [mode]);

  // while the server works the dialog stays open: Escape would hide the outcome, not stop the restore
  const close = () => {
    if (step === 'laeuft') return;
    ref.current?.close();
  };
  const onDialogClose = () => {
    // the whole app reloads after a restore, so every view shows the restored state and not a cached one
    if (restored.current) location.reload();
    else onClose();
  };

  const check = async () => {
    setError('');
    setWorking(
      pick === 'datei' && file ? `Lädt die Datei hoch (${mb(file.size)}) und prüft sie …` : 'Prüft die Sicherung …',
    );
    try {
      let p: Plan;
      if (pick === 'datei') {
        if (!file) throw new Error('Bitte zuerst eine Sicherungsdatei auswählen.');
        p = await api<Plan>('/api/restore/file', {
          method: 'PUT',
          body: file,
          headers: { 'Content-Type': 'application/zip' },
        });
      } else {
        const [where, name] = [pick.slice(0, pick.indexOf('|')), pick.slice(pick.indexOf('|') + 1)];
        p = await api<Plan>('/api/restore/check', {
          method: 'POST',
          json: where === 'lokal' ? { name } : { target: where, name },
        });
      }
      setPlan(p);
      setIncompleteOk(false);
      setStep('pruefung');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking('');
    }
  };

  /**
   * After a lost connection: did it go through? The server notes every finished restore; one that is still running
   * keeps it busy. Neither (and the note unchanged) means it failed or never arrived, and then nothing changed.
   */
  const outcomeAfterDrop = async (before: string | null) => {
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      try {
        const s = await api<RestoreState>('/api/restore/state');
        if (s.busy) continue;
        return s.last && s.last.at !== before ? s.last : null;
      } catch {
        // still no connection, try again
      }
    }
    throw new Error('no answer');
  };

  const apply = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setStep('laeuft');
    let before: string | null;
    try {
      // the note of the last restore as it is now: a different one later means this one went through
      before = (await api<RestoreState>('/api/restore/state')).last?.at ?? null;
    } catch (err) {
      setError((err as Error).message);
      setStep('bestaetigen');
      return;
    }
    try {
      // what this device has not sent yet goes to the server first, so it is in the safety copy and not lost
      setWorking('Sendet Ungesendetes von diesem Gerät …');
      await syncOtherDrafts(null);
      setWorking(
        undo ? 'Macht die Wiederherstellung rückgängig …' : 'Sichert den jetzigen Stand und stellt wieder her …',
      );
      const r = undo
        ? await api<RestoreRecord>('/api/restore/undo', { method: 'POST', json: { password } })
        : await api<RestoreRecord>('/api/restore/apply', {
            method: 'POST',
            json: { id: plan?.id, password, allowIncomplete: incompleteOk },
          });
      restored.current = true;
      setResult(r);
      setPassword('');
      setStep('ergebnis');
    } catch (err) {
      // no answer, or one from a proxy in between (502-504) while the server may still be working: ask the server
      if (err instanceof ApiError && (err.status === 0 || (err.status >= 502 && err.status <= 504))) {
        setWorking('Die Verbindung ist abgebrochen. Prüft, ob die Wiederherstellung durchgelaufen ist …');
        try {
          const r = await outcomeAfterDrop(before);
          if (r) {
            restored.current = true;
            setResult(r);
            setStep('ergebnis');
          } else {
            setError('Nicht wiederhergestellt: der Server hat nichts geändert. Bitte noch einmal versuchen.');
            setStep('bestaetigen');
          }
        } catch {
          // it may have gone through: the app must not keep showing the old state
          restored.current = true;
          setStep('unklar');
        }
      } else {
        setError((err as Error).message);
        // an expired check has to be repeated from the start; a wrong password only needs another try
        setStep(err instanceof ApiError && err.status === 410 ? 'quelle' : 'bestaetigen');
      }
    } finally {
      setWorking('');
    }
  };

  const local = sources?.local ?? [];
  const shown = showAll ? local : local.slice(0, SHOWN);
  // after a restore in this dialog, "Rückgängig machen" undoes that one
  const undone = result ?? last;
  const blocked = !!plan && (plan.problems.length > 0 || !plan.content);
  const title =
    step === 'ergebnis'
      ? undo
        ? 'Rückgängig gemacht'
        : 'Wiederhergestellt'
      : undo
        ? 'Wiederherstellung rückgängig machen'
        : 'Sicherung wiederherstellen';
  const stepLabel = undo
    ? null
    : {
        quelle: '1 von 4 · Quelle wählen',
        pruefung: '2 von 4 · Prüfung, noch nichts geändert',
        bestaetigen: '3 von 4 · Bestätigen',
        laeuft: '3 von 4 · Bestätigen',
        ergebnis: '4 von 4 · Ergebnis',
        unklar: '4 von 4 · Ergebnis',
      }[step];

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: a click on the backdrop closes, Escape is handled by <dialog>
    <dialog
      ref={ref}
      className="lp-dialog lp-restore"
      onClose={onDialogClose}
      onCancel={(e) => step === 'laeuft' && e.preventDefault()}
      onClick={(e) => e.target === ref.current && close()}
      aria-labelledby="lp-restore-title"
    >
      {stepLabel && <p className="lp-restore__step">{stepLabel}</p>}
      <h2 id="lp-restore-title">{title}</h2>

      {step === 'quelle' && (
        <>
          <p>
            Ersetzt alle Mitschriften auf dem Server durch den Stand der Sicherung, für alle Geräte. Vorher wird der
            jetzige Stand gesichert.
          </p>
          <fieldset className="lp-restore__sources">
            <legend className="lp-visually-hidden">Quelle</legend>
            <h3>Sicherung dieser Installation</h3>
            {!sources ? (
              <p className="lp-muted">Lädt …</p>
            ) : !local.length ? (
              <p className="lp-muted">Hier gibt es noch keine Sicherung.</p>
            ) : (
              <div className="lp-snaps">
                {shown.map((s) => (
                  <SnapshotChoice
                    key={s.name}
                    s={s}
                    list={shown}
                    value={`lokal|${s.name}`}
                    checked={pick === `lokal|${s.name}`}
                    onPick={() => setPick(`lokal|${s.name}`)}
                  />
                ))}
                {local.length > SHOWN && !showAll && (
                  <button type="button" className="lp-btn lp-btn--ghost lp-btn--small" onClick={() => setShowAll(true)}>
                    Ältere Stände zeigen ({local.length - SHOWN})
                  </button>
                )}
              </div>
            )}
            {sources?.targets.map((t) => (
              <div key={t.path}>
                <h3>
                  Sicherungsziel <span className="lp-mono lp-break">{t.path}</span>
                </h3>
                {t.error ? (
                  <p className="lp-banner" data-tone="error">
                    {t.error}
                  </p>
                ) : !t.snapshots.length ? (
                  <p className="lp-muted">Dort liegt noch keine Sicherung.</p>
                ) : (
                  <div className="lp-snaps">
                    {(showAll ? t.snapshots : t.snapshots.slice(0, SHOWN)).map((s) => (
                      <SnapshotChoice
                        key={s.name}
                        s={s}
                        list={t.snapshots}
                        value={`${t.path}|${s.name}`}
                        checked={pick === `${t.path}|${s.name}`}
                        onPick={() => setPick(`${t.path}|${s.name}`)}
                      />
                    ))}
                    {t.snapshots.length > SHOWN && !showAll && (
                      <button
                        type="button"
                        className="lp-btn lp-btn--ghost lp-btn--small"
                        onClick={() => setShowAll(true)}
                      >
                        Ältere Stände zeigen ({t.snapshots.length - SHOWN})
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
            <h3>Sicherungsdatei</h3>
            <label className="lp-snap">
              <input
                type="radio"
                name="quelle"
                value="datei"
                checked={pick === 'datei'}
                onChange={() => setPick('datei')}
              />
              <span className="lp-snap__when">Datei von diesem oder einem anderen Gerät</span>
              <span className="lp-snap__kind">heruntergeladen aus der Windows-App oder aus Docker</span>
            </label>
            {pick === 'datei' && (
              <label className="lp-restore__file">
                <span>Sicherungsdatei (.zip)</span>
                <input
                  type="file"
                  accept=".zip,application/zip"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
              </label>
            )}
          </fieldset>
        </>
      )}

      {step === 'pruefung' && plan && (
        <>
          <ul className="lp-checks">
            {plan.source.kind === 'datei' && <li data-ok="true">Datei vollständig, alle Prüfsummen stimmen</li>}
            {plan.problems.length ? (
              plan.problems.map((p) => (
                <li key={p} data-ok="false">
                  {p}
                </li>
              ))
            ) : (
              <li data-ok="true">Datenbank unbeschädigt und passt zu dieser Version</li>
            )}
            {!blocked &&
              (plan.missingFiles ? (
                <li data-ok="false">
                  {n(plan.missingFiles, 'Bild oder Anhang fehlt', 'Bilder oder Anhänge fehlen')} in dieser Sicherung
                </li>
              ) : (
                <li data-ok="true">Alle Bilder und Anhänge sind enthalten</li>
              ))}
          </ul>
          {plan.content && (
            <dl className="lp-restore__facts">
              <dt>Erstellt</dt>
              <dd>
                {fmtMoment(plan.source.at)}
                {plan.source.kind === 'datei'
                  ? plan.source.version &&
                    ` · ${APP_NAME} ${plan.source.version}${plan.source.deployment ? ` (${DEPLOYMENT[plan.source.deployment] ?? plan.source.deployment})` : ''}`
                  : ` · ${kindLabel(plan.source.kind, plan.source.version)}`}
              </dd>
              <dt>Inhalt</dt>
              <dd>
                {n(plan.content.days, 'Tag', 'Tage')}
                {plan.content.firstDay &&
                  plan.content.lastDay &&
                  `, ${fmtDate(plan.content.firstDay)} bis ${fmtDate(plan.content.lastDay)}`}
                <br />
                {n(plan.content.files, 'Bild oder Anhang', 'Bilder und Anhänge')}
                <br />
                {n(plan.content.questions, 'Frage', 'Fragen')}, {n(plan.content.keySentences, 'Merksatz', 'Merksätze')},{' '}
                {n(plan.content.versions, 'Version', 'Versionen')}
              </dd>
              <dt>Jetzt</dt>
              <dd>
                {n(plan.current.days, 'Tag', 'Tage')}, zuletzt geändert {fmtMoment(plan.current.lastChange)}
              </dd>
            </dl>
          )}
          {blocked ? (
            <p className="lp-banner" data-tone="error">
              Diese Sicherung lässt sich nicht wiederherstellen. Es wurde nichts geändert.
            </p>
          ) : (
            <>
              {plan.current.newer > 0 && (
                <p className="lp-banner" data-tone="warn">
                  {n(plan.current.newer, 'Tag wurde', 'Tage wurden')} nach dem Stand der Sicherung geändert. Diese
                  Änderungen stehen danach nur noch in der Sicherheitskopie; „Rückgängig machen“ holt sie zurück.
                </p>
              )}
              {plan.missingFiles > 0 && (
                <div className="lp-banner" data-tone="error">
                  <span>
                    Unvollständige Sicherung: {n(plan.missingFiles, 'Bild oder Anhang ist', 'Bilder oder Anhänge sind')}{' '}
                    weder in der Sicherung noch auf diesem Server (zum Beispiel {plan.missingExamples[0]}). Sie wären
                    nach dem Wiederherstellen nicht zu sehen.
                  </span>
                  <label className="lp-check">
                    <input type="checkbox" checked={incompleteOk} onChange={(e) => setIncompleteOk(e.target.checked)} />
                    Trotzdem wiederherstellen, obwohl die Sicherung unvollständig ist
                  </label>
                </div>
              )}
              {plan.externalImages > 0 && (
                <p className="lp-banner" data-tone="info">
                  {n(plan.externalImages, 'Bild ist', 'Bilder sind')} nur als Link auf eine Webseite gespeichert; sie
                  erscheinen nur, solange die Webseite sie anbietet.
                </p>
              )}
            </>
          )}
        </>
      )}

      {(step === 'bestaetigen' || step === 'laeuft') && (
        <form id="lp-restore-confirm" onSubmit={apply}>
          {undo ? (
            <p>
              Holt den Stand zurück, der vor der Wiederherstellung {undone ? `vom ${fmtMoment(undone.at)} ` : ''}galt.
            </p>
          ) : null}
          <ul className="lp-restore__promise">
            <li>Der jetzige Stand wird vorher vollständig gesichert.</li>
            <li>
              {undo
                ? 'Dieser Stand ersetzt Mitschriften, Bilder, Fragen, Wiederholungen, Versionen und Einstellungen.'
                : 'Die Sicherung ersetzt Mitschriften, Bilder, Fragen, Wiederholungen, Versionen und Einstellungen.'}
            </li>
            <li>Klappt etwas nicht, bleibt alles wie vorher.</li>
            <li>Dein Passwort und deine Anmeldungen bleiben, wie sie sind.</li>
          </ul>
          {pendingDrafts > 0 && (
            <p className="lp-banner" data-tone="info">
              Auf diesem Gerät {pendingDrafts === 1 ? 'ist ein Tag' : `sind ${pendingDrafts} Tage`} noch nicht beim
              Server. Sie werden vorher gesendet und landen in der Sicherheitskopie.
            </p>
          )}
          <label className="lp-restore__pw">
            <span>Zur Bestätigung dein Passwort</span>
            <input
              type="password"
              name="restore-password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={step === 'laeuft'}
              required
              autoFocus
            />
          </label>
        </form>
      )}

      {step === 'ergebnis' && result && (
        <>
          <p>
            {undo
              ? `Der Stand vor der Wiederherstellung ist zurück: ${n(result.days, 'Tag', 'Tage')} und ${n(result.files, 'Bild oder Anhang', 'Bilder und Anhänge')}.`
              : `${n(result.days, 'Tag', 'Tage')} und ${n(result.files, 'Bild oder Anhang', 'Bilder und Anhänge')} sind zurück. Nachgeprüft: der Inhalt stimmt mit der Sicherung überein.`}
          </p>
          {result.missingFiles > 0 && (
            <p className="lp-banner" data-tone="warn">
              {n(result.missingFiles, 'Bild oder Anhang fehlt', 'Bilder oder Anhänge fehlen')}
              {undo ? ', sie fehlten schon vor der Wiederherstellung.' : ', wie bei der Prüfung angekündigt.'}
            </p>
          )}
          <dl className="lp-restore__facts">
            <dt>Vorheriger Stand</dt>
            <dd className="lp-mono lp-break">backups/db/{result.safetyCopy}</dd>
          </dl>
          <p className="lp-help">
            Andere geöffnete Geräte laden den neuen Stand. Was dort noch nicht gesendet war, landet unter „Versionen“
            als Kopie; nichts geht verloren.
          </p>
        </>
      )}

      {step === 'unklar' && (
        <p className="lp-banner" data-tone="warn">
          Der Server antwortet gerade nicht, deshalb ist unklar, ob die Wiederherstellung durchgelaufen ist. Verloren
          geht nichts: entweder ist alles wie vorher, oder der vorherige Stand liegt als Sicherheitskopie bereit. Sobald
          der Server wieder erreichbar ist, zeigen die Einstellungen unter „Letzte Wiederherstellung“, was passiert ist.
        </p>
      )}

      {error && (
        <p className="lp-banner" data-tone="error" role="alert">
          {error}
        </p>
      )}

      <div className="lp-dialog__actions">
        {/* in the row of buttons, so a progress line appearing does not push them down */}
        <p className="lp-dialog__working" role="status">
          {working}
        </p>
        {step === 'quelle' && (
          <>
            <button type="button" className="lp-btn lp-btn--ghost" onClick={close}>
              Abbrechen
            </button>
            <button
              type="button"
              className="lp-btn lp-btn--primary"
              onClick={check}
              disabled={!!working || !pick || (pick === 'datei' && !file)}
            >
              Prüfen
            </button>
          </>
        )}
        {step === 'pruefung' && (
          <>
            <button type="button" className="lp-btn lp-btn--ghost" onClick={() => setStep('quelle')}>
              Zurück
            </button>
            <button
              type="button"
              className="lp-btn lp-btn--primary"
              onClick={() => setStep('bestaetigen')}
              disabled={blocked || (!!plan?.missingFiles && !incompleteOk)}
            >
              Weiter
            </button>
          </>
        )}
        {(step === 'bestaetigen' || step === 'laeuft') && (
          <>
            <button type="button" className="lp-btn lp-btn--ghost" onClick={close} disabled={step === 'laeuft'}>
              Abbrechen
            </button>
            <button
              type="submit"
              form="lp-restore-confirm"
              className="lp-btn lp-btn--primary"
              disabled={step === 'laeuft'}
            >
              {undo ? 'Rückgängig machen' : 'Wiederherstellen'}
            </button>
          </>
        )}
        {step === 'ergebnis' && (
          <>
            {!undo && (
              <button
                type="button"
                className="lp-btn"
                onClick={() => {
                  setUndo(true);
                  setError('');
                  setStep('bestaetigen');
                }}
              >
                Rückgängig machen
              </button>
            )}
            <button type="button" className="lp-btn lp-btn--primary" onClick={close}>
              Fertig
            </button>
          </>
        )}
        {step === 'unklar' && (
          <button type="button" className="lp-btn lp-btn--primary" onClick={close}>
            Schließen
          </button>
        )}
      </div>
    </dialog>
  );
}
