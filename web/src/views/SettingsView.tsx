import { useEffect, useState } from 'react';
import { APP_NAME, PRODUCT, RELEASES_URL, SOURCE_URL } from '../../../shared/product.ts';
import { api } from '../api.ts';
import { Icon } from '../components/Icon.tsx';
import { type ThemeSetting, WIDTH_LABELS, type WidthSetting } from '../lib/theme.ts';
import { CodeLanguageSettings } from './CodeLanguageSettings.tsx';
import { BackupSettings, type Status } from './settings/BackupSettings.tsx';
import { Setting, SettingsSection } from './settings/Setting.tsx';
import { UpdateSettings } from './settings/UpdateSettings.tsx';

const SECTIONS = [
  ['einst-darstellung', 'Darstellung'],
  ['einst-editor', 'Editor und Spielwiese'],
  ['einst-daten', 'Daten und Sicherung'],
  ['einst-zugang', 'Zugang und Sicherheit'],
  ['einst-ueber', 'Version und Updates'],
] as const;

/**
 * Everything on one page, in five sections with a jump list (variant A of the 0.7.0-beta.2 design): one place to
 * look, nothing hidden on subpages. Each section says whom it applies to.
 */
export function SettingsView({
  theme,
  setTheme,
  width,
  setWidth,
  version,
  onHelp,
}: {
  theme: ThemeSetting;
  setTheme: (t: ThemeSetting) => void;
  width: WidthSetting;
  setWidth: (w: WidthSetting) => void;
  version: string;
  onHelp: () => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState({ current: '', next: '' });
  const [pwMsg, setPwMsg] = useState('');

  const load = () => {
    api<Status>('/api/status')
      .then(setStatus)
      .catch(() => {});
  };
  useEffect(load, []);

  const changePw = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api<{ message: string }>('/api/password', { method: 'POST', json: pw });
      setPwMsg(r.message);
      setPw({ current: '', next: '' });
    } catch (err) {
      setPwMsg((err as Error).message);
    }
  };

  const logout = async () => {
    await api('/api/logout', { method: 'POST' }).catch(() => {});
    location.reload();
  };

  // the page lives under #/einstellungen: a jump must not change the address, so it scrolls instead of linking
  const jump = (id: string) => {
    const target = document.getElementById(id);
    target?.scrollIntoView({ block: 'start' });
    target?.querySelector('h2')?.focus({ preventScroll: true });
  };

  return (
    <div className="lp-page lp-page--wide">
      <h1>Einstellungen</h1>
      <div className="lp-settings">
        <nav className="lp-settings__nav" aria-label="Bereiche">
          <ul>
            {SECTIONS.map(([id, title]) => (
              <li key={id}>
                <button type="button" onClick={() => jump(id)}>
                  {title}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="lp-settings__sections">
          <SettingsSection id="einst-darstellung" title="Darstellung" scope="Gilt nur auf diesem Gerät.">
            <Setting label="Farbschema" labelId="lp-theme-label">
              <div className="lp-segment" role="radiogroup" aria-labelledby="lp-theme-label">
                {(
                  [
                    ['system', 'Wie System'],
                    ['hell', 'Hell'],
                    ['dunkel', 'Dunkel'],
                  ] as const
                ).map(([v, l]) => (
                  <label key={v}>
                    <input type="radio" name="theme" value={v} checked={theme === v} onChange={() => setTheme(v)} />
                    {l}
                  </label>
                ))}
              </div>
            </Setting>
            <Setting
              label="Breite der Mitschrift"
              labelId="lp-width-label"
              help="Standard liest sich am besten. Breit und Volle Breite geben Screenshots, Code und Tabellen mehr Platz."
            >
              <div className="lp-segment" role="radiogroup" aria-labelledby="lp-width-label">
                {(Object.keys(WIDTH_LABELS) as WidthSetting[]).map((v) => (
                  <label key={v}>
                    <input type="radio" name="width" value={v} checked={width === v} onChange={() => setWidth(v)} />
                    {WIDTH_LABELS[v]}
                  </label>
                ))}
              </div>
            </Setting>
          </SettingsSection>

          <SettingsSection id="einst-editor" title="Editor und Spielwiese" scope="Gilt für alle Geräte.">
            <CodeLanguageSettings />
            <Setting label="Spielwiese">
              <p>Anordnung und Vorschaubreite merkt sich jedes Gerät beim Benutzen.</p>
            </Setting>
          </SettingsSection>

          <SettingsSection
            id="einst-daten"
            title="Daten und Sicherung"
            scope="Sicherungen schreibt der Server. Wiederherstellen ersetzt den Stand auf dem Server für alle Geräte."
          >
            <BackupSettings status={status} reload={load} />
          </SettingsSection>

          <SettingsSection id="einst-zugang" title="Zugang und Sicherheit" scope="Gilt für alle Geräte.">
            <Setting label="Passwort">
              {pwOpen ? (
                <form onSubmit={changePw} className="lp-form">
                  <label>
                    <span>Aktuelles Passwort</span>
                    <input
                      name="current-password"
                      type="password"
                      autoComplete="current-password"
                      value={pw.current}
                      onChange={(e) => setPw({ ...pw, current: e.target.value })}
                      required
                    />
                  </label>
                  <label>
                    <span>Neues Passwort (mindestens 8 Zeichen)</span>
                    <input
                      name="new-password"
                      type="password"
                      autoComplete="new-password"
                      minLength={8}
                      value={pw.next}
                      onChange={(e) => setPw({ ...pw, next: e.target.value })}
                      required
                    />
                  </label>
                  <div className="lp-row">
                    <button type="submit" className="lp-btn">
                      Passwort ändern
                    </button>
                    <button type="button" className="lp-btn lp-btn--ghost" onClick={() => setPwOpen(false)}>
                      Abbrechen
                    </button>
                  </div>
                </form>
              ) : (
                <button type="button" className="lp-btn" onClick={() => setPwOpen(true)}>
                  Passwort ändern …
                </button>
              )}
              {pwMsg && <p role="status">{pwMsg}</p>}
            </Setting>
            <Setting label="Verbindung">
              {window.isSecureContext ? (
                <p>Gesichert (HTTPS oder direkt an diesem PC). Bilder einfügen und offline arbeiten gehen hier.</p>
              ) : (
                <p className="lp-banner" data-tone="warn">
                  Diese Adresse ist nicht verschlüsselt (kein HTTPS). Bilder einfügen und das Arbeiten ohne Verbindung
                  gehen nur über eine HTTPS-Adresse (zum Beispiel Tailscale oder ein Reverse-Proxy) oder direkt an dem
                  PC, auf dem {APP_NAME} läuft.
                </p>
              )}
            </Setting>
            <Setting label="Sicherungsdateien">
              <p>
                Enthalten weder Passwort noch Anmeldungen. Nach dem Wiederherstellen gilt das Passwort dieser
                Installation weiter.
              </p>
            </Setting>
            <Setting label="Abmelden">
              <button type="button" className="lp-btn" onClick={logout}>
                <Icon name="logout" size={18} /> Auf diesem Gerät abmelden
              </button>
            </Setting>
          </SettingsSection>

          <SettingsSection
            id="einst-ueber"
            title="Version und Updates"
            scope="Gilt für diese Installation. Updates installiert nur der Server-PC, nach deiner Bestätigung."
          >
            <UpdateSettings version={status?.version ?? version} deployment={status?.deployment} />
            <Setting label="Hilfe und Feedback">
              <div className="lp-row">
                <button type="button" className="lp-btn" onClick={onHelp}>
                  Tastenkürzel und Hilfe
                </button>
                {RELEASES_URL && (
                  <a className="lp-btn" href={`${RELEASES_URL}/blob/main/FEEDBACK.md`} target="_blank" rel="noreferrer">
                    Fehler oder Wunsch melden
                  </a>
                )}
              </div>
            </Setting>
            <Setting label="Lizenzen">
              <p>
                {APP_NAME} {PRODUCT.copyright}. Freie Software unter der GNU Affero General Public License, Version 3 (
                {PRODUCT.license}), ohne jede Gewährleistung. Du darfst sie unter den Bedingungen dieser Lizenz nutzen,
                ändern und weitergeben.
              </p>
              <p>
                <a href="/lizenz.txt" target="_blank" rel="noreferrer">
                  Lizenztext
                </a>
                {SOURCE_URL && (
                  <>
                    {' · '}
                    <a href={SOURCE_URL} target="_blank" rel="noreferrer">
                      Quellcode
                    </a>
                  </>
                )}
                {' · '}
                <a href="/lizenzen.txt" target="_blank" rel="noreferrer">
                  Verwendete Open-Source-Bausteine
                </a>
              </p>
            </Setting>
          </SettingsSection>
        </div>
      </div>
    </div>
  );
}
