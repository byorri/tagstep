import { useRef, useState, useSyncExternalStore } from 'react';
import { ApiError, api } from '../api.ts';
import {
  ALL_LANGUAGES,
  applyCodeLanguages,
  type CodeLanguages,
  currentLanguages,
  PLAIN,
  subscribeLanguages,
} from '../editor/languages.ts';
import { Setting } from './settings/Setting.tsx';

const CHOICES = Object.entries(ALL_LANGUAGES)
  .filter(([key]) => key !== PLAIN)
  .sort(([, a], [, b]) => a.name.localeCompare(b.name, 'de'));

/** Languages in the code block picker, the same on every device: two rows of the settings page. */
export function CodeLanguageSettings() {
  const stored = useSyncExternalStore(subscribeLanguages, currentLanguages);
  // what was clicked but is not saved yet; null shows the stored choice
  const [pending, setPending] = useState<CodeLanguages | null>(null);
  const [msg, setMsg] = useState('');
  const queue = useRef(Promise.resolve());
  const latest = useRef(0);
  const langs = pending ?? stored;

  // one request after the other, so an older answer never overtakes a newer click
  const save = (next: CodeLanguages) => {
    setPending(next);
    setMsg('');
    const request = ++latest.current;
    queue.current = queue.current.then(async () => {
      try {
        const saved = await api<{ codeLanguages: CodeLanguages }>('/api/preferences', {
          method: 'PUT',
          json: { codeLanguages: next },
        });
        applyCodeLanguages(saved.codeLanguages);
        if (request === latest.current) {
          setPending(null);
          setMsg('Gespeichert. Gilt für neu geöffnete Tage.');
        }
      } catch (e) {
        // a newer click is still on its way and carries this change too; it reports for both
        if (request !== latest.current) return;
        setPending(null);
        setMsg(
          e instanceof ApiError && e.status === 0
            ? 'Keine Verbindung: die Auswahl wurde nicht gespeichert.'
            : `Nicht gespeichert: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    });
  };

  const toggle = (key: string) => {
    const on = !langs.enabled.includes(key);
    // keep the order of the list, so the picker stays alphabetical
    const enabled = CHOICES.map(([k]) => k).filter((k) => (k === key ? on : langs.enabled.includes(k)));
    const keep = langs.preferred === PLAIN || enabled.includes(langs.preferred);
    save({ enabled, preferred: keep ? langs.preferred : (enabled[0] ?? PLAIN) });
  };

  return (
    <>
      <Setting label="Sprache für neue Codeblöcke" labelId="lp-standardsprache">
        <select
          className="lp-select"
          name="standardsprache"
          aria-labelledby="lp-standardsprache"
          value={langs.preferred}
          onChange={(e) => save({ ...langs, preferred: e.target.value })}
        >
          {langs.enabled.map((k) => (
            <option key={k} value={k}>
              {ALL_LANGUAGES[k]?.name ?? k}
            </option>
          ))}
          <option value={PLAIN}>Klartext</option>
        </select>
      </Setting>
      <Setting
        label="Sprachen in der Auswahl"
        help="Klartext ist immer dabei. Ein vorhandener Codeblock behält seine Sprache, auch wenn sie hier ausgeschaltet wird. Code aus VS Code bringt seine Sprache beim Einfügen mit."
      >
        <p>{langs.enabled.map((k) => ALL_LANGUAGES[k]?.name ?? k).join(', ') || 'Nur Klartext'}</p>
        <details className="lp-disclosure">
          <summary>
            Sprachen auswählen ({langs.enabled.length} von {CHOICES.length})
          </summary>
          <fieldset className="lp-langs">
            <legend className="lp-visually-hidden">Sprachen in der Auswahl eines Codeblocks</legend>
            {CHOICES.map(([key, lang]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  name="sprache"
                  value={key}
                  checked={langs.enabled.includes(key)}
                  onChange={() => toggle(key)}
                />
                {lang.name}
              </label>
            ))}
          </fieldset>
        </details>
        {msg && <p role="status">{msg}</p>}
      </Setting>
    </>
  );
}
