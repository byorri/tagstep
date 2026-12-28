import { useState } from 'react';
import { APP_NAME } from '../../../shared/product.ts';
import { ApiError, api } from '../api.ts';
import { ByorriLink } from '../components/ByorriLink.tsx';
import { PasswordHelp } from './PasswordHelp.tsx';

type Session = { setupNeeded: boolean; deployment?: string; resetWindow?: boolean };

// The Windows app comes here with the code from the data folder behind the #, so that nobody has to type it: for the
// first password, or to get in while too many wrong ones block signing in (server/setupCode.ts, ADR 0022).
const codeFromApp = () => /^#einrichtung=([A-Z0-9-]+)$/.exec(location.hash)?.[1] ?? '';

export function LoginView({ session, onDone }: { session: Session; onDone: () => void }) {
  const setup = session.setupNeeded;
  const [code, setCode] = useState(codeFromApp);
  const [typed, setTyped] = useState(!code);
  const [blocked, setBlocked] = useState(false);
  const askCode = typed && (setup || blocked);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgotten, setForgotten] = useState<'help' | 'window' | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (setup && pw !== pw2) return setErr('Die beiden Passwörter stimmen nicht überein.');
    setBusy(true);
    setErr('');
    try {
      await api(setup ? '/api/setup' : '/api/login', {
        method: 'POST',
        json: { password: pw, code },
      });
      if (codeFromApp()) history.replaceState(null, '', location.pathname);
      onDone();
    } catch (e2) {
      setErr((e2 as Error).message);
      setTyped(true);
      if (e2 instanceof ApiError && e2.status === 429) setBlocked(true);
    } finally {
      setBusy(false);
    }
  };

  // in the Windows app a window of its own takes the new password; everywhere else this page only says how
  const forgot = async () => {
    setErr('');
    setForgotten(null);
    if (!session.resetWindow) return setForgotten('help');
    try {
      await api('/api/password/window', { method: 'POST' });
      setForgotten('window');
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  if (forgotten === 'help')
    return (
      <main className="lp-login">
        <PasswordHelp deployment={session.deployment} onBack={() => setForgotten(null)} />
        <ByorriLink />
      </main>
    );

  return (
    <main className="lp-login">
      <form className="lp-login__card" onSubmit={submit}>
        <img src="/icon-192.png" alt="" width={48} height={48} />
        <h1>{setup ? `${APP_NAME} einrichten` : APP_NAME}</h1>
        {setup && (
          <p>
            Lege ein Passwort fest. Damit meldest du dich auf Laptop und iPhone an; dieses Gerät bleibt 180 Tage
            angemeldet.
          </p>
        )}
        {askCode && (
          <>
            <label>
              <span>{setup ? 'Einrichtungscode' : 'Anmeldecode, um nicht zu warten'}</span>
              <input
                name="setup-code"
                autoFocus={setup}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="XXXX-XXXX-XXXX"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required={setup}
              />
            </label>
            {setup ? (
              <p>
                Der Code steht im Protokoll des Servers und in der Datei einrichtungscode.txt im Datenordner. In der
                Windows-App {APP_NAME} über das Startmenü öffnen, dann ist er schon eingetragen.
              </p>
            ) : (
              <SignInCodeHelp deployment={session.deployment} />
            )}
          </>
        )}
        <label>
          <span>{setup ? 'Neues Passwort (mindestens 8 Zeichen)' : 'Passwort'}</span>
          <input
            name="password"
            type="password"
            autoFocus={!askCode}
            autoComplete={setup ? 'new-password' : 'current-password'}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            minLength={setup ? 8 : undefined}
            required
          />
        </label>
        {setup && (
          <label>
            <span>Passwort wiederholen</span>
            <input
              name="password-repeat"
              type="password"
              autoComplete="new-password"
              value={pw2}
              onChange={(e) => setPw2(e.target.value)}
              required
            />
          </label>
        )}
        {err && (
          <p className="lp-banner" data-tone="warn" role="alert">
            {err}
          </p>
        )}
        <button type="submit" className="lp-btn lp-btn--primary" disabled={busy}>
          {setup ? 'Passwort festlegen' : 'Anmelden'}
        </button>
        {!setup && (
          <button type="button" className="lp-login__forgot" onClick={forgot}>
            Passwort vergessen?
          </button>
        )}
        {forgotten === 'window' && (
          <p className="lp-banner" data-tone="info" role="status">
            Auf dem Desktop ist ein Fenster für das neue Passwort offen. Nicht zu sehen? Rechtsklick auf das {APP_NAME}
            -Symbol neben der Uhr, dann „Passwort zurücksetzen …“.
          </p>
        )}
      </form>
      <ByorriLink />
    </main>
  );
}

/** Where the code is that lets the owner in while someone else keeps guessing. */
function SignInCodeHelp({ deployment }: { deployment?: string }) {
  if (deployment === 'docker')
    return (
      <p>
        Der Code steht auf dem Rechner, auf dem {APP_NAME} läuft. Dort ausführen:{' '}
        <code>docker exec lernpilot cat /data/anmeldecode.txt</code>
      </p>
    );
  return (
    <p>
      Der Code steht auf dem Rechner, auf dem {APP_NAME} läuft, in der Datei anmeldecode.txt im Datenordner.
      {deployment === 'windows' && ` ${APP_NAME} dort über das Startmenü öffnen, dann ist er schon eingetragen.`}
    </p>
  );
}
