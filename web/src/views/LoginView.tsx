import { useState } from 'react';
import { APP_NAME } from '../../../shared/product.ts';
import { api } from '../api.ts';
import { ByorriLink } from '../components/ByorriLink.tsx';

// The Windows app comes here with the setup code behind the #, so that nobody has to type it (server/setupCode.ts).
const codeFromApp = () => /^#einrichtung=([A-Z0-9-]+)$/.exec(location.hash)?.[1] ?? '';

export function LoginView({ session, onDone }: { session: { setupNeeded: boolean }; onDone: () => void }) {
  const setup = session.setupNeeded;
  const [code, setCode] = useState(codeFromApp);
  const [typed, setTyped] = useState(!code);
  const askCode = setup && typed;
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (setup && pw !== pw2) return setErr('Die beiden Passwörter stimmen nicht überein.');
    setBusy(true);
    setErr('');
    try {
      await api(setup ? '/api/setup' : '/api/login', {
        method: 'POST',
        json: setup ? { password: pw, code } : { password: pw },
      });
      if (codeFromApp()) history.replaceState(null, '', location.pathname);
      onDone();
    } catch (e2) {
      setErr((e2 as Error).message);
      setTyped(true);
    } finally {
      setBusy(false);
    }
  };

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
              <span>Einrichtungscode</span>
              <input
                name="setup-code"
                autoFocus
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="XXXX-XXXX-XXXX"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
            </label>
            <p>
              Der Code steht im Protokoll des Servers und in der Datei einrichtungscode.txt im Datenordner. In der
              Windows-App {APP_NAME} über das Startmenü öffnen, dann ist er schon eingetragen.
            </p>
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
      </form>
      <ByorriLink />
    </main>
  );
}
