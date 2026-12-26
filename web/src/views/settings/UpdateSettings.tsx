import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { UpdateStatus } from '../../../../server/updates.ts';
import { APP_NAME, RELEASES_URL } from '../../../../shared/product.ts';
import { api, flushUploads, pendingCounts } from '../../api.ts';
import { syncOtherDrafts } from '../../sync.ts';
import { Setting } from './Setting.tsx';

export type Updates = UpdateStatus & { atServer: boolean };

const DEPLOYMENT: Record<string, string> = { windows: 'Windows-App', docker: 'Docker', local: 'Entwicklungskopie' };
const CHANNEL: Record<string, string> = { beta: 'Beta', stable: 'Stabil' };
/** the sidebar hides its dot for a version the user put off with "Später" */
export const LATER_KEY = 'lp-update-spaeter';
export const UPDATES_EVENT = 'lp-updates';

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '';
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;

/** The release notes as plain text: headings ("Neu:"), list items, `code`; ** only stresses and is dropped. */
function Notes({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let items: string[] = [];
  const inline = (s: string) =>
    s
      .replace(/\*\*/g, '')
      .split(/(`[^`]+`)/)
      // biome-ignore lint/suspicious/noArrayIndexKey: parts of a fixed text, never reordered
      .map((part, i) => (part.startsWith('`') ? <code key={i}>{part.slice(1, -1)}</code> : part));
  const flush = () => {
    if (items.length)
      blocks.push(
        <ul key={blocks.length}>
          {items.map((t, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: lines of a fixed text, never reordered
            <li key={i}>{inline(t)}</li>
          ))}
        </ul>,
      );
    items = [];
  };
  for (const line of text.split('\n')) {
    if (line.startsWith('- ')) items.push(line.slice(2));
    else if (line.startsWith('  ') && items.length) items[items.length - 1] += ` ${line.trim()}`;
    else if (line.trim()) {
      flush();
      blocks.push(<h4 key={blocks.length}>{inline(line.trim())}</h4>);
    }
  }
  flush();
  return <div className="lp-update__notes">{blocks}</div>;
}

/** "Version und Updates" (ADR 0011, design of 0.7.0-beta.3): check, download, install, connection, way back. */
export function UpdateSettings({ version, deployment }: { version: string; deployment?: string }) {
  const [u, setU] = useState<Updates | null>(null);
  const [working, setWorking] = useState('');
  const [msg, setMsg] = useState('');
  const [confirm, setConfirm] = useState<'neu' | 'vorher' | null>(null);

  const apply = (s: Updates | UpdateStatus) => {
    // a field the server leaves out is gone (a finished download); only atServer comes from GET alone
    setU((old) => ({ atServer: old?.atServer ?? false, ...s }));
    window.dispatchEvent(new Event(UPDATES_EVENT));
  };
  const load = () =>
    api<Updates>('/api/updates')
      .then((s) => {
        apply(s);
        // seen here: the start page no longer needs to show it
        if (s.result && !s.result.seen)
          void api('/api/updates/dismiss', { method: 'POST', json: {} })
            .then(() => window.dispatchEvent(new Event(UPDATES_EVENT)))
            .catch(() => {});
      })
      .catch(() => {});
  // biome-ignore lint/correctness/useExhaustiveDependencies: once on opening the page
  useEffect(() => void load(), []);

  // follow a running download or a sign-in that waits for GitHub
  const following = !!(u?.download && !u.download.error) || !!u?.login.pending;
  // biome-ignore lint/correctness/useExhaustiveDependencies: load only reads the server
  useEffect(() => {
    if (!following) return;
    const t = window.setInterval(load, 1000);
    return () => window.clearInterval(t);
  }, [following]);

  const act = async (label: string, path: string, json?: unknown) => {
    setWorking(label);
    setMsg('');
    try {
      apply(await api<UpdateStatus>(path, { method: 'POST', json: json ?? {} }));
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setWorking('');
    }
  };

  if (!u)
    return (
      <Setting label="Version">
        <p>
          {version}
          {deployment && ` · ${DEPLOYMENT[deployment] ?? deployment}`}
        </p>
      </Setting>
    );

  const offer = u.offer;
  const windows = u.deployment === 'windows';
  const downloading = u.download && !u.download.error;
  const later = () => {
    if (offer) localStorage.setItem(LATER_KEY, offer.version);
    window.dispatchEvent(new Event(UPDATES_EVENT));
    setMsg(`Erinnerung ausgeblendet, bis eine neuere Version als ${offer?.version} erscheint.`);
  };

  const noAccess = u.error?.kind === 'zugang';
  const accessLost = noAccess && u.login.offered && !!u.login.connected;
  const needsLogin = noAccess && u.login.offered && !u.login.connected;

  const newVersion = (): ReactNode => {
    if (!u.enabled)
      return (
        <p>
          Diese Installation wird nicht über die App aktualisiert.{' '}
          {RELEASES_URL && (
            <a href={`${RELEASES_URL}/releases`} target="_blank" rel="noreferrer">
              Neue Versionen auf der Download-Seite
            </a>
          )}
        </p>
      );
    return (
      <>
        {u.result && !u.result.ok && (
          <p className="lp-banner" data-tone="warn" role="status">
            {u.result.message} Protokoll: {u.result.log ? `logs\\${u.result.log}` : 'logs'} im Datenordner.
          </p>
        )}
        {u.result?.ok && (
          <p>
            <span className="lp-dot" aria-hidden="true" />
            <strong>
              {u.result.target === 'neu' ? 'Aktualisiert' : 'Zurückgesetzt'} auf {u.result.to}.
            </strong>{' '}
            <span className="lp-help">
              Sicherung von vorher: {when(u.result.at)}, geprüft ({u.result.backup}).
            </span>
          </p>
        )}
        {u.error?.kind === 'offline' && (
          <p className="lp-help">Letzte Suche {when(u.error.at)} fehlgeschlagen: keine Verbindung zu GitHub.</p>
        )}
        {(u.error?.kind === 'grenze' || (noAccess && !u.login.offered)) && (
          <p className="lp-banner" data-tone="info">
            {u.error?.message}
          </p>
        )}
        {u.error?.kind === 'abgelaufen' && (
          <p className="lp-banner" data-tone="warn" role="status">
            {u.error.message}
          </p>
        )}
        {u.error?.kind === 'ungueltig' && (
          <p className="lp-banner" data-tone="error" role="alert">
            Die Update-Information ist nicht vertrauenswürdig und wurde verworfen. Es wurde nichts geladen oder
            installiert. ({u.error.message})
          </p>
        )}
        {u.error?.kind === 'speichern' && (
          <p className="lp-banner" data-tone="error" role="alert">
            {u.error.message}
          </p>
        )}
        {accessLost && (
          <div className="lp-banner" data-tone="info">
            <span>
              Die GitHub-Verbindung gilt nicht mehr, zum Beispiel weil sie lange nicht genutzt, bei GitHub entfernt oder
              auf einem anderen PC eingerichtet wurde. Deine Daten sind davon nicht betroffen.
            </span>
          </div>
        )}
        {needsLogin && (
          <p>
            Die Beta-Versionen liegen in einem geschlossenen GitHub-Bereich. Zum Suchen und Laden verbindest du einmal
            dein eigenes GitHub-Konto, das zur Beta eingeladen ist (unten).
          </p>
        )}
        {offer ? (
          <div className="lp-update">
            <p className="lp-update__title">
              <strong>{offer.version} ist verfügbar</strong>
              <span className="lp-pill lp-pill--accent">{CHANNEL[offer.channel] ?? offer.channel}</span>
              <span className="lp-help">
                veröffentlicht am {new Date(offer.released).toLocaleDateString('de-DE')}
                {windows && ` · ${mb(offer.size)}`}
              </span>
            </p>
            <Notes text={offer.notes} />
            <p className="lp-help">
              Herausgeber-Signatur geprüft: Die Update-Information stammt unverändert vom Herausgeber.{' '}
              {offer.migration
                ? 'Das Datenformat wird umgestellt; zurück zur alten Version geht danach nur über die Sicherung von vor dem Update.'
                : 'Das Datenformat bleibt gleich.'}
            </p>
            {offer.blockedBy && (
              <p className="lp-banner" data-tone="warn">
                Diese Version setzt {offer.blockedBy} voraus. Bitte zuerst {offer.blockedBy} von der Download-Seite
                installieren.
              </p>
            )}
            {u.deployment === 'docker' && <DockerHint offer={offer.version} installed={u.installed} arch={u.arch} />}
            {windows && !u.atServer && (
              <p className="lp-banner" data-tone="info">
                Installieren geht nur direkt am PC, auf dem {APP_NAME} läuft. Auf diesem Gerät siehst du nur, dass es
                ein Update gibt.
              </p>
            )}
            {windows && u.atServer && !offer.blockedBy && windowsActions()}
          </div>
        ) : (
          !u.error &&
          (u.lastCheck ? (
            <p>
              <span className="lp-dot" aria-hidden="true" />
              <strong>Du hast die neueste Version.</strong>
            </p>
          ) : (
            <p className="lp-help">Noch nicht gesucht.</p>
          ))
        )}
      </>
    );
  };

  const windowsActions = () => {
    if (!offer) return null;
    if (downloading && u.download)
      return (
        <>
          <progress className="lp-update__bar" max={u.download.total} value={u.download.bytes}>
            {Math.round((u.download.bytes / u.download.total) * 100)} %
          </progress>
          <p className="lp-help" role="status">
            {mb(u.download.bytes)} von {mb(u.download.total)} geladen. Du kannst weiterschreiben.
          </p>
        </>
      );
    if (u.download?.error)
      return (
        <>
          <p className="lp-banner" data-tone="error" role="alert">
            {u.download.error}
          </p>
          <div className="lp-row">
            <button
              type="button"
              className="lp-btn lp-btn--primary"
              onClick={() => act('Lädt …', '/api/updates/download')}
            >
              Erneut laden
            </button>
          </div>
        </>
      );
    if (offer.downloaded)
      return (
        <>
          <p>
            Geladen und geprüft. Vor der Installation speichert {APP_NAME} alles, schreibt eine Sicherung und prüft sie.
            Das Fenster schließt sich kurz und öffnet sich danach wieder.
          </p>
          <div className="lp-row">
            <button type="button" className="lp-btn lp-btn--primary" onClick={() => setConfirm('neu')}>
              Jetzt installieren …
            </button>
            <button type="button" className="lp-btn lp-btn--ghost" onClick={later}>
              Später
            </button>
          </div>
        </>
      );
    return (
      <div className="lp-row">
        {offer.downloadable && (
          <button
            type="button"
            className="lp-btn lp-btn--primary"
            onClick={() => act('Lädt …', '/api/updates/download')}
          >
            Update laden
          </button>
        )}
        <button type="button" className="lp-btn lp-btn--ghost" onClick={later}>
          Später
        </button>
      </div>
    );
  };

  return (
    <>
      <Setting label="Installiert">
        <p>
          {u.installed} · {DEPLOYMENT[u.deployment] ?? u.deployment}
          {u.channel && ` · Kanal ${CHANNEL[u.channel] ?? u.channel}`}
        </p>
      </Setting>

      {u.enabled && u.auto === null && (
        <Setting label="Automatisch suchen?">
          <p>
            {APP_NAME} fragt dann höchstens einmal am Tag bei GitHub nach, ob es eine neue Version gibt. Du kannst das
            jederzeit ändern.
          </p>
          <div className="lp-row">
            <button
              type="button"
              className="lp-btn lp-btn--primary"
              onClick={() => act('', '/api/updates/auto', { on: true })}
            >
              Ja, automatisch suchen
            </button>
            <button type="button" className="lp-btn" onClick={() => act('', '/api/updates/auto', { on: false })}>
              Nein, ich suche selbst
            </button>
          </div>
        </Setting>
      )}

      <Setting label="Neue Version" help={u.lastCheck ? `Zuletzt gesucht ${when(u.lastCheck)}.` : undefined}>
        {newVersion()}
      </Setting>

      {u.enabled && (
        <Setting
          label="Automatisch suchen"
          labelId="lp-auto-label"
          help="Höchstens einmal am Tag, nie beim Start. Abgefragt werden nur die Versionsliste und die Beschreibung der neuesten Version bei GitHub."
        >
          <div className="lp-row">
            <div className="lp-segment" role="radiogroup" aria-labelledby="lp-auto-label">
              {(
                [
                  [true, 'An'],
                  [false, 'Aus'],
                ] as const
              ).map(([v, l]) => (
                <label key={l}>
                  <input
                    type="radio"
                    name="update-auto"
                    checked={u.auto === v}
                    onChange={() => act('', '/api/updates/auto', { on: v })}
                  />
                  {l}
                </label>
              ))}
            </div>
            <button
              type="button"
              className="lp-btn"
              disabled={!!working}
              onClick={() => act('Sucht …', '/api/updates/check')}
            >
              Jetzt suchen
            </button>
          </div>
          <p className="lp-help">
            Bei jeder Abfrage erhält GitHub die üblichen Verbindungsdaten (zum Beispiel deine IP-Adresse)
            {u.login.offered && ' und, wenn du verbunden bist, dein GitHub-Konto'}. Mitschriften, Bilder und Lernstand
            werden nie übertragen.
          </p>
        </Setting>
      )}

      {u.enabled && u.login.offered && <GitHubLogin u={u} act={act} />}

      {u.enabled && windows && u.atServer && (
        <Setting label="Ohne Verbindung" help="Mit Dateien, die du im Browser geladen hast.">
          <div className="lp-row">
            <a className="lp-btn" href={`${RELEASES_URL}/releases`} target="_blank" rel="noreferrer">
              Download-Seite öffnen
            </a>
            <FilesPicker apply={apply} setMsg={setMsg} />
          </div>
          <p className="lp-help">
            Wähle drei Dateien aus demselben Release: das Setup, <code>manifest-beta.json</code> und{' '}
            <code>manifest-beta.json.sig</code>. Danach gelten dieselben Prüfungen wie beim Laden aus der App.
          </p>
        </Setting>
      )}

      {u.rollback && (
        <Setting label="Rückweg">
          {u.rollback.possible && windows && u.atServer ? (
            <>
              <p>Vorherige Version {u.rollback.version}, mit geprüfter Sicherung von vor dem Update.</p>
              <button type="button" className="lp-btn" onClick={() => setConfirm('vorher')}>
                {u.rollback.version} wieder installieren …
              </button>
            </>
          ) : (
            <p className="lp-help">
              {u.rollback.reason ?? `Zurück zu ${u.rollback.version} geht nur direkt am PC, auf dem ${APP_NAME} läuft.`}
            </p>
          )}
        </Setting>
      )}

      <p className="lp-update__status" role="status">
        {working}
      </p>
      {msg && (
        <p className="lp-banner" data-tone="error" role="alert">
          {msg}
        </p>
      )}
      {confirm && (
        <InstallDialog
          target={confirm}
          version={confirm === 'neu' ? (offer?.version ?? '') : (u.rollback?.version ?? '')}
          noWayBack={
            confirm === 'neu' && offer && !offer.wayBack
              ? offer.migration
                ? `Diese Version stellt die Daten um. Zurück zu ${u.installed} geht danach nur mit der Sicherung von vor dem Update.`
                : `Das Setup von ${u.installed} liegt hier nicht vor. Zurück geht es danach nur von Hand mit diesem Setup, nicht mit einem Klick.`
              : ''
          }
          onClose={() => setConfirm(null)}
          onDone={apply}
        />
      )}
    </>
  );
}

function DockerHint({ offer, installed, arch }: { offer: string; installed: string; arch: string }) {
  const file = `lernpilot-${offer}-${arch}.tar`;
  const commands = `docker load -i ${file}\ndocker compose up -d`;
  const [copied, setCopied] = useState(false);
  return (
    <>
      <p>Aktualisieren machst du mit Docker; {APP_NAME} greift nicht auf Docker zu.</p>
      <ol className="lp-update__steps">
        <li>
          Von der{' '}
          <a href={`${RELEASES_URL}/releases`} target="_blank" rel="noreferrer">
            Download-Seite
          </a>{' '}
          <code>{file}</code> laden.
        </li>
        <li>
          Im Ordner mit der <code>docker-compose.yml</code>:<pre className="lp-update__cmd">{commands}</pre>
        </li>
      </ol>
      <div className="lp-row">
        <button
          type="button"
          className="lp-btn"
          onClick={() =>
            navigator.clipboard?.writeText(commands).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          Befehle kopieren
        </button>
        <span className="lp-help" role="status">
          {copied ? 'Kopiert.' : ''}
        </span>
      </div>
      <p className="lp-help">
        Beim ersten Start sichert {APP_NAME} den alten Stand automatisch („Sicherung vor einem Update“). Zurück, solange
        sich das Datenformat nicht geändert hat: <code>LERNPILOT_IMAGE=lernpilot:{installed}</code> in <code>.env</code>{' '}
        eintragen und <code>docker compose up -d</code>. Sonst die Sicherung von vor dem Update wiederherstellen.
      </p>
    </>
  );
}

function GitHubLogin({ u, act }: { u: Updates; act: (label: string, path: string) => Promise<void> }) {
  const p = u.login.pending;
  return (
    <Setting
      label="GitHub-Verbindung"
      help="Nur nötig, solange die Beta-Versionen nicht öffentlich sind. Die Verbindung darf nur die Beta-Versionen lesen."
    >
      {p ? (
        <>
          <p>
            Öffne{' '}
            <a href={p.verificationUri} target="_blank" rel="noreferrer">
              {p.verificationUri.replace('https://', '')}
            </a>
            , melde dich an und gib diesen Code ein:
          </p>
          <p className="lp-update__code">{p.userCode}</p>
          <div className="lp-row">
            <button type="button" className="lp-btn" onClick={() => navigator.clipboard?.writeText(p.userCode)}>
              Code kopieren
            </button>
            <button
              type="button"
              className="lp-btn lp-btn--ghost"
              onClick={() => act('', '/api/updates/connect/cancel')}
            >
              Abbrechen
            </button>
          </div>
          <p className="lp-help" role="status">
            Warte auf die Bestätigung bei GitHub … gültig bis{' '}
            {new Date(p.expiresAt).toLocaleTimeString('de-DE', { timeStyle: 'short' })}. {APP_NAME} sieht dein
            GitHub-Passwort nie.
          </p>
        </>
      ) : u.login.connected ? (
        <>
          <p>
            <span className="lp-dot" aria-hidden="true" />
            Verbunden als <strong>{u.login.connected.login ?? 'GitHub-Konto'}</strong> seit{' '}
            {new Date(u.login.connected.since).toLocaleDateString('de-DE')}
          </p>
          <div className="lp-row">
            {u.error?.kind === 'zugang' && (
              <button
                type="button"
                className="lp-btn lp-btn--primary"
                onClick={() => act('Verbindet …', '/api/updates/connect')}
              >
                Neu verbinden
              </button>
            )}
            <button type="button" className="lp-btn" onClick={() => act('', '/api/updates/disconnect')}>
              Verbindung trennen
            </button>
            <a
              className="lp-btn lp-btn--ghost"
              href="https://github.com/settings/apps/authorizations"
              target="_blank"
              rel="noreferrer"
            >
              Zugriff bei GitHub ansehen
            </a>
          </div>
          <p className="lp-help">
            Trennen löscht den Zugang auf diesem Server. Ganz entziehen kannst du ihn bei GitHub unter „Zugriff bei
            GitHub ansehen“.
          </p>
        </>
      ) : (
        <>
          <div className="lp-row">
            <button
              type="button"
              className="lp-btn lp-btn--primary"
              onClick={() => act('Verbindet …', '/api/updates/connect')}
            >
              Mit GitHub verbinden
            </button>
          </div>
          <p className="lp-help">
            Freiwillig. {APP_NAME} funktioniert ohne GitHub und ohne Internet genauso. Gespeichert wird nur ein
            Lesezugang, getrennt von deinen Daten und nie in Sicherungen oder Exporten.
          </p>
        </>
      )}
    </Setting>
  );
}

/** "Heruntergeladenes Update prüfen": setup, manifest and signature, chosen together. */
function FilesPicker({ apply, setMsg }: { apply: (s: UpdateStatus) => void; setMsg: (m: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [working, setWorking] = useState('');
  const pick = async (files: FileList | null) => {
    const list = [...(files ?? [])];
    const setup = list.find((f) => f.name.toLowerCase().endsWith('.exe'));
    const manifest = list.find((f) => /^manifest-[a-z]+\.json$/.test(f.name));
    const sig = list.find((f) => manifest && f.name === `${manifest.name}.sig`);
    if (input.current) input.current.value = '';
    if (!setup || !manifest || !sig) {
      setMsg(
        'Bitte alle drei Dateien zusammen auswählen: das Setup (.exe), manifest-beta.json und manifest-beta.json.sig.',
      );
      return;
    }
    setMsg('');
    try {
      setWorking('Prüft die Update-Information …');
      await api('/api/updates/manifest', {
        method: 'POST',
        json: { manifest: await manifest.text(), signature: await sig.text() },
      });
      setWorking('Prüft das Setup …');
      apply(
        await api<UpdateStatus>('/api/updates/setup', {
          method: 'PUT',
          body: setup,
          headers: { 'Content-Type': 'application/vnd.microsoft.portable-executable' },
        }),
      );
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setWorking('');
    }
  };
  return (
    <>
      <label className="lp-btn">
        Heruntergeladenes Update prüfen …
        <input
          ref={input}
          type="file"
          multiple
          accept=".exe,.json,.sig"
          className="lp-visually-hidden"
          onChange={(e) => void pick(e.target.files)}
        />
      </label>
      <span className="lp-help" role="status">
        {working}
      </span>
    </>
  );
}

/** Before installing: everything saved here, what happens, and what Windows may do with a setup that has no
 * Windows code signature. Installs only when nothing on this device waits for the server. */
function InstallDialog({
  target,
  version,
  noWayBack,
  onClose,
  onDone,
}: {
  target: 'neu' | 'vorher';
  version: string;
  /** why there is no way back with one click after this update; empty when there is */
  noWayBack: string;
  onClose: () => void;
  onDone: (s: UpdateStatus) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState<{ uploads: number; drafts: number } | null>(null);
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');

  const checkPending = async () => {
    await flushUploads();
    await syncOtherDrafts(null);
    setPending(await pendingCounts().catch(() => ({ uploads: 0, drafts: 0 })));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once when the dialog opens
  useEffect(() => {
    ref.current?.showModal();
    void checkPending();
  }, []);

  const waiting = pending ? pending.drafts + pending.uploads : 0;
  const install = async () => {
    setWorking('Sicherung wird geschrieben und geprüft …');
    setError('');
    try {
      const s = await api<UpdateStatus>('/api/updates/install', { method: 'POST', json: { target } });
      onDone(s);
      setWorking(`${APP_NAME} schließt sich jetzt und startet nach der Installation von selbst neu.`);
    } catch (e) {
      setError((e as Error).message);
      setWorking('');
    }
  };

  return (
    <dialog ref={ref} className="lp-dialog" onClose={onClose} aria-labelledby="lp-install-title">
      <h2 id="lp-install-title">
        {version} {target === 'neu' ? 'jetzt installieren?' : 'wieder installieren?'}
      </h2>
      <ol className="lp-update__steps">
        <li>
          {pending === null
            ? 'Prüft, ob alles beim Server ist …'
            : waiting
              ? `Auf diesem Gerät ${waiting === 1 ? 'ist noch ein Eintrag' : `sind noch ${waiting} Einträge oder Bilder`} nicht beim Server.`
              : 'Alle Einträge dieses Geräts sind beim Server.'}
        </li>
        <li>Eine Sicherung wird geschrieben und geprüft. Ohne geprüfte Sicherung wird nichts installiert.</li>
        <li>{APP_NAME} schließt sich, das Setup ersetzt das Programm. Deine Daten bleiben, wo sie sind.</li>
        <li>{APP_NAME} startet von selbst neu und zeigt das Ergebnis.</li>
      </ol>
      {noWayBack && <p className="lp-help">{noWayBack}</p>}
      {waiting > 0 && (
        <p className="lp-banner" data-tone="warn">
          Bitte erst wieder verbinden oder warten, bis alles gesendet ist. Danach erneut prüfen.
        </p>
      )}
      <p className="lp-banner" data-tone="info">
        Das Setup hat keine Windows-Codesignatur. Die Herausgeber-Signatur hat {APP_NAME} geprüft, Windows kennt sie
        aber nicht. Smart App Control kann das Setup deshalb blockieren; dann bleibt die bisherige Version installiert
        und {APP_NAME} meldet das.
      </p>
      <p className="lp-help">
        Andere Geräte: Was dort offline geschrieben wurde, bleibt auf dem Gerät gespeichert und wird nach dem Update
        nachgereicht.
      </p>
      {error && (
        <p className="lp-banner" data-tone="error" role="alert">
          {error}
        </p>
      )}
      <div className="lp-dialog__actions">
        <p className="lp-dialog__working" role="status">
          {working}
        </p>
        <button type="button" className="lp-btn lp-btn--ghost" onClick={() => ref.current?.close()}>
          Abbrechen
        </button>
        {waiting > 0 ? (
          <button type="button" className="lp-btn" onClick={() => void checkPending()}>
            Erneut prüfen
          </button>
        ) : (
          <button
            type="button"
            className="lp-btn lp-btn--primary"
            disabled={pending === null || !!working}
            onClick={() => void install()}
          >
            Installieren
          </button>
        )}
      </div>
    </dialog>
  );
}
