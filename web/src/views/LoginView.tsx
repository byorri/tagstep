import { useState } from 'react';
import { APP_NAME } from '../../../shared/product.ts';
import { api } from '../api.ts';
import { ByorriLink } from '../components/ByorriLink.tsx';

type Session = { setupNeeded: boolean; setupAllowed: boolean; setupWithCode?: boolean };

export function LoginView({ session, onDone }: { session: Session; onDone: () => void }) {
  const setup = session.setupNeeded;
  const withCode = setup && !session.setupAllowed && !!session.setupWithCode;
  const [code, setCode] = useState('');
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
        json: withCode ? { password: pw, code } : { password: pw },
      });
      onDone();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="lp-login">
      <form className="lp-login__card" onSubmit={submit}>
        <img src="/icon-192.png" alt="" width={48} height={48} />
        <h1>{setup ? `${APP_NAME} einrichten` : APP_NAME}</h1>
        {setup && !session.setupAllowed && !withCode ? (
          <p>
            Das Passwort wird einmalig direkt an dem PC festgelegt, auf dem {APP_NAME} läuft (Adresse mit localhost).
            Danach kannst du dich hier anmelden.
          </p>
        ) : (
          <>
            {setup && (
              <p>
                Lege ein Passwort fest. Damit meldest du dich auf Laptop und iPhone an; dieses Gerät bleibt 180 Tage
                angemeldet.
              </p>
            )}
            {withCode && (
              <label>
                <span>Einrichtungscode (steht im Protokoll des Servers)</span>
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
            )}
            <label>
              <span>{setup ? 'Neues Passwort (mindestens 8 Zeichen)' : 'Passwort'}</span>
              <input
                name="password"
                type="password"
                autoFocus={!withCode}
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
          </>
        )}
      </form>
      <ByorriLink />
    </main>
  );
}
