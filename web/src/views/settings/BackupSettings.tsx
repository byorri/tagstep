import { useEffect, useState } from 'react';
import { APP_NAME } from '../../../../shared/product.ts';
import { api, pendingCounts } from '../../api.ts';
import { Icon } from '../../components/Icon.tsx';
import { fmtAge, fmtMoment } from '../../lib/dates.ts';
import { RestoreDialog, type RestoreRecord, sourceLabel } from './RestoreDialog.tsx';
import { Setting } from './Setting.tsx';

export type BackupTarget = {
  target: string;
  ok: boolean;
  at: string;
  snapshot?: string;
  filesCopied?: number;
  error?: string;
  lastOk?: string;
  missingFiles?: number;
  externalImages?: number;
};
export type Status = {
  version: string;
  backups: BackupTarget[];
  backupCheckedAt: string | null;
  extraTargets: number;
  backupTargets: { path: string; sameDrive: boolean }[];
  canEditTargets: boolean;
  targetsFromEnv?: boolean;
  deployment?: string;
  lastRestore: RestoreRecord | null;
  passwordChange: { at: string; origin: 'einrichtung' | 'app' | 'rechner' } | null;
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Daten und Sicherung": what is saved where, whether it worked, and the ways out (file, restore, export). */
export function BackupSettings({ status, reload }: { status: Status | null; reload: () => void }) {
  const [pending, setPending] = useState<{ uploads: number; drafts: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [newTarget, setNewTarget] = useState('');
  const [targetMsg, setTargetMsg] = useState('');
  const [dialog, setDialog] = useState<'restore' | 'undo' | null>(null);

  useEffect(() => {
    pendingCounts()
      .then(setPending)
      .catch(() => {});
  }, []);

  const backupNow = async () => {
    setBusy(true);
    setMsg('');
    try {
      const r = await api<BackupTarget[] | null>('/api/backups/run', { method: 'POST' });
      setMsg(r?.every((x) => x.ok) ? 'Sicherung erstellt.' : 'Mindestens ein Sicherungsziel ist fehlgeschlagen.');
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setTargetMsg('Prüfe den Ordner und sichere dorthin …');
    try {
      const r = await api<{ target: string; sameDrive: boolean; results: BackupTarget[] | null }>(
        '/api/backups/targets',
        { method: 'POST', json: { path: newTarget } },
      );
      const result = r.results?.find((x) => x.target === r.target);
      setTargetMsg(
        result?.ok
          ? `Eingetragen und gesichert.${r.sameDrive ? ` Achtung: liegt auf derselben Festplatte wie ${APP_NAME}.` : ''}`
          : `Eingetragen, aber die Sicherung dorthin ist fehlgeschlagen: ${result?.error ?? 'unbekannt'}`,
      );
      setNewTarget('');
      reload();
    } catch (err) {
      setTargetMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const removeTarget = async (path: string) => {
    if (!confirm(`Sicherungsziel ${path} austragen? Die Sicherungen dort bleiben erhalten.`)) return;
    try {
      await api('/api/backups/targets/remove', { method: 'POST', json: { path } });
      setTargetMsg('Ausgetragen. Die Sicherungen in diesem Ordner bleiben erhalten.');
      reload();
    } catch (err) {
      setTargetMsg((err as Error).message);
    }
  };

  const local = status?.backups[0];
  const failed = status?.backups.filter((b) => !b.ok) ?? [];
  const last = status?.lastRestore;

  return (
    <>
      <Setting
        label="Automatische Sicherung"
        help="Jede Stunde, wenn sich etwas geändert hat. Ältere Stände werden ausgedünnt: alle der letzten 2 Tage, danach einer pro Tag, Woche und Monat."
      >
        {!status ? (
          <p className="lp-muted">Lädt …</p>
        ) : !local ? (
          <p className="lp-banner" data-tone="warn">
            Noch keine Sicherung gelaufen. Die erste startet kurz nach dem Start des Servers, oder jetzt mit „Jetzt
            sichern“.
          </p>
        ) : (
          <>
            <p className="lp-backup-last">
              <span className="lp-dot" data-ok={local.lastOk ? 'true' : 'false'} aria-hidden="true" />
              Letzte erfolgreiche Sicherung:{' '}
              <strong>{local.lastOk ? `${fmtMoment(local.lastOk)} (${fmtAge(local.lastOk)})` : 'noch keine'}</strong>
            </p>
            {failed.map((b) => (
              <p key={b.target} className="lp-banner" data-tone="error" role="alert">
                <span>
                  {b.target === local.target ? 'Die Sicherung auf diesem Server' : `Die Kopie nach ${b.target}`} ist am{' '}
                  {fmtMoment(b.at)} fehlgeschlagen: {b.error}. Zuletzt erfolgreich: {fmtMoment(b.lastOk)}.
                </span>
              </p>
            ))}
            {local.ok && !!local.missingFiles && (
              <p className="lp-banner" data-tone="warn">
                Unvollständig: {count(local.missingFiles, 'Bild oder Anhang fehlt', 'Bilder oder Anhänge fehlen')} auf
                dem Server. Meist hat ein Gerät sie noch nicht hochgeladen; dort {APP_NAME} öffnen, sobald es Verbindung
                hat.
              </p>
            )}
            {!!local.externalImages && (
              <p className="lp-banner" data-tone="info">
                {count(local.externalImages, 'Bild ist', 'Bilder sind')} nur als Link auf eine Webseite gespeichert und
                deshalb in keiner Sicherung. Wer es behalten will, speichert es und fügt es als Datei ein.
              </p>
            )}
            <ul className="lp-backups">
              {status.backups.map((b) => (
                <li key={b.target}>
                  <span className="lp-dot" data-ok={b.ok ? 'true' : 'false'} aria-hidden="true" />
                  <span>
                    {b.ok ? fmtMoment(b.at) : `Fehler ${fmtMoment(b.at)}`}{' '}
                    {b.target === local.target ? 'auf diesem Server' : 'nach'}{' '}
                    <span className="lp-mono lp-break">{b.target}</span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {status && status.extraTargets === 0 && (
          <p className="lp-banner" data-tone="warn">
            Kein weiteres Sicherungsziel: Alle Sicherungen liegen auf derselben Festplatte wie {APP_NAME}. Gegen einen
            Festplattenausfall hilft ein Ziel auf einem anderen Gerät oder regelmäßig die Sicherungsdatei.
          </p>
        )}
      </Setting>

      <Setting
        label="Vollständige Sicherung"
        help="Eine Datei mit allen Mitschriften, Bildern, Anhängen, Markierungen, Fragen, Wiederholungen, Versionen und Einstellungen. Passt auf jede Installation, auch von Windows nach Docker."
      >
        <div className="lp-row">
          <button type="button" className="lp-btn" onClick={backupNow} disabled={busy}>
            {busy ? 'Sichert …' : 'Jetzt sichern'}
          </button>
          <a className="lp-btn" href="/api/backup.zip" download>
            <Icon name="download" size={18} /> Sicherungsdatei herunterladen
          </a>
          <button type="button" className="lp-btn" onClick={() => setDialog('restore')}>
            Wiederherstellen …
          </button>
        </div>
        {msg && <p role="status">{msg}</p>}
        <p className="lp-help">
          Die Sicherungsdatei ist nicht verschlüsselt. Sie enthält deine Notizen, aber weder Passwort noch Anmeldungen.
        </p>
      </Setting>

      {last && (
        <Setting label="Letzte Wiederherstellung">
          <p>
            {fmtMoment(last.at)} aus {sourceLabel(last.source)}. Der Stand davor liegt als Sicherheitskopie bereit.
          </p>
          <button type="button" className="lp-btn" onClick={() => setDialog('undo')}>
            Rückgängig machen …
          </button>
        </Setting>
      )}

      <Setting
        label="Weitere Sicherungsziele"
        help="Schützt vor einem Festplattenausfall. Nur direkt am Server-PC änderbar."
      >
        {status?.backupTargets.length ? (
          <ul className="lp-targets">
            {status.backupTargets.map((t) => (
              <li key={t.path}>
                <span className="lp-mono lp-break">{t.path}</span>
                {t.sameDrive && (
                  <span className="lp-pill lp-pill--warn">
                    Gleiche Festplatte wie {APP_NAME}, schützt nicht vor Ausfall
                  </span>
                )}
                {status.canEditTargets && (
                  <button type="button" className="lp-btn lp-btn--small" onClick={() => void removeTarget(t.path)}>
                    Austragen
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="lp-muted">Noch keins eingetragen.</p>
        )}
        {status?.canEditTargets ? (
          <form className="lp-form lp-targetform" onSubmit={addTarget}>
            <label>
              <span>
                Ordner auf USB-Festplatte oder NAS, z. B. E:\{APP_NAME}-Sicherung oder \\nas\sicherung\{APP_NAME}
              </span>
              <input
                name="backup-target"
                value={newTarget}
                onChange={(e) => setNewTarget(e.target.value)}
                spellCheck={false}
                autoComplete="off"
                required
              />
            </label>
            <button type="submit" className="lp-btn" disabled={busy}>
              Prüfen und eintragen
            </button>
          </form>
        ) : (
          status && (
            <p className="lp-muted">
              {status.targetsFromEnv
                ? 'Die Sicherungsziele legt die Server-Konfiguration fest (LERNPILOT_BACKUP_TARGETS, bei Docker in der docker-compose.yml).'
                : 'Sicherungsziele lassen sich nur direkt am Server-PC ändern (Adresse mit localhost), nicht über Tailscale oder vom Handy.'}
            </p>
          )
        )}
        {targetMsg && <p role="status">{targetMsg}</p>}
      </Setting>

      <Setting label="Dieses Gerät">
        {pending && (pending.uploads || pending.drafts) ? (
          <p className="lp-banner" data-tone="warn">
            Noch nicht beim Server: {count(pending.drafts, 'Tag', 'Tage')}, {count(pending.uploads, 'Bild', 'Bilder')}.
            Wird automatisch gesendet, sobald die Verbindung steht. Erst dann ist es in einer Sicherung.
          </p>
        ) : (
          <p>Alles ist beim Server angekommen.</p>
        )}
      </Setting>

      <Setting
        label="Export zum Lesen"
        help={`Markdown und Bilder, lesbar ohne ${APP_NAME}. Zum Weitergeben und Archivieren, nicht zum Wiederherstellen.`}
      >
        <a className="lp-btn" href="/api/export.zip" download>
          <Icon name="download" size={18} /> Alles exportieren (ZIP)
        </a>
      </Setting>

      {dialog && (
        <RestoreDialog
          mode={dialog}
          last={last ?? null}
          pendingDrafts={pending?.drafts ?? 0}
          onClose={() => {
            setDialog(null);
            reload();
          }}
        />
      )}
    </>
  );
}
