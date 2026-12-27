import { type ReactNode, useEffect, useRef, useState } from 'react';
import { APP_NAME } from '../../../shared/product.ts';
import { copyText } from '../lib/clipboard.ts';

const DOCKER_COMMAND = 'docker exec -it lernpilot node scripts/passwort.ts';

/** Where a forgotten password is replaced: at the computer that runs the server, never from this page (ADR 0018). */
export function PasswordHelp({ deployment, onBack }: { deployment?: string; onBack: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  // the form this replaces is gone, and with it the focus
  useEffect(() => title.current?.focus(), []);

  return (
    <section className="lp-login__card" aria-labelledby="passwort-hilfe">
      <h1 id="passwort-hilfe" ref={title} tabIndex={-1}>
        Passwort zurücksetzen
      </h1>
      {deployment === 'docker' ? <DockerSteps /> : <PcSteps windowsApp={deployment === 'windows'} />}
      <p className="lp-help">
        Einträge, Bilder, Versionen und Sicherungen bleiben unverändert. Was auf diesem Gerät noch nicht gesendet ist,
        wird nach der Anmeldung gesendet.
      </p>
      <button type="button" className="lp-btn" onClick={onBack}>
        Zurück zur Anmeldung
      </button>
    </section>
  );
}

const Steps = ({ children }: { children: ReactNode }) => (
  <ol className="lp-login__steps">
    {children}
    <li>Zweimal das neue Passwort eingeben.</li>
    <li>Hier mit dem neuen Passwort anmelden.</li>
  </ol>
);

function PcSteps({ windowsApp }: { windowsApp: boolean }) {
  return (
    <>
      <p>
        Das geht nur an dem Rechner, auf dem {APP_NAME} läuft. So kann auch niemand sonst dein Passwort aus der Ferne
        ändern.
      </p>
      <Steps>
        {windowsApp ? (
          <li>
            Dort mit der rechten Maustaste auf das {APP_NAME}-Symbol neben der Uhr klicken, dann „Passwort zurücksetzen
            …“.
          </li>
        ) : (
          <li>
            Dort im Programmordner <code>passwort-lernpilot.cmd</code> doppelklicken, unter Linux{' '}
            <code>npm run passwort</code> ausführen.
          </li>
        )}
      </Steps>
    </>
  );
}

function DockerSteps() {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <>
      <p>
        Das geht nur auf dem Rechner, Server oder NAS, auf dem {APP_NAME} läuft. So kann auch niemand sonst dein
        Passwort aus der Ferne ändern.
      </p>
      <Steps>
        <li>
          Dort ein Terminal öffnen und diesen Befehl ausführen:
          <pre className="lp-update__cmd">{DOCKER_COMMAND}</pre>
          <div className="lp-row">
            <button
              type="button"
              className="lp-btn lp-btn--small"
              onClick={() => void copyText(DOCKER_COMMAND).then(setCopied)}
            >
              Befehl kopieren
            </button>
            <span className="lp-help" role="status">
              {copied === null ? '' : copied ? 'Kopiert.' : 'Kopieren ging nicht, bitte von Hand markieren.'}
            </span>
          </div>
        </li>
      </Steps>
      <p>
        Ohne Terminal, zum Beispiel in Docker Desktop oder auf dem NAS: die Konsole des Containers „lernpilot“ öffnen
        und dort <code>node scripts/passwort.ts</code> ausführen.
      </p>
    </>
  );
}
