// The playground (ADR 0006): the HTML, CSS and JavaScript of a section in tabs, with preview and console. It works
// on a copy; only "In die Mitschrift übernehmen" writes back, through the day's editor (one undo step there).
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { type CodeSource, composeDocument, scriptName } from '../../../shared/playground.ts';
import { Icon } from '../components/Icon.tsx';
import { StableLabel } from '../components/StableLabel.tsx';
import { FormatterUnavailable, formatCode } from '../editor/formatCode.ts';
import { copyText } from '../lib/clipboard.ts';
import { CodeEditor, type CodeEditorHandle } from './CodeEditor.tsx';
import { errorHint } from './errorHints.ts';
import type { ApplyResult, PlaygroundFile } from './files.ts';
import {
  type ConsoleEntry,
  clampWidth,
  HALT_TEXT,
  MAX_WIDTH,
  MIN_WIDTH,
  PreviewFrame,
  RUN_LABELS,
  type Shown,
} from './PreviewFrame.tsx';

type Props = {
  title: string;
  files: PlaygroundFile[];
  start: string;
  onApply: (files: PlaygroundFile[]) => ApplyResult;
  onClose: () => void;
};

/** common viewport widths: small and large phone, tablet, laptop, desktop */
const PRESETS = [320, 390, 768, 1280, 1440];
type Layout = 'beside' | 'below';
const LAYOUT_LABELS = ['Nebeneinander', 'Untereinander'];

const LAYOUT_KEY = 'lp-playground-layout';
const DEVICE_KEY = 'lp-playground-device';
const MAX_ENTRIES = 500;
const FOLLOW_MS = 300;

const changed = (f: PlaygroundFile) => f.code !== f.original && (f.sourceId !== null || f.code.trim() !== '');

function stored<T>(key: string, allowed: readonly T[], fallback: T): T {
  const raw = localStorage.getItem(key);
  return allowed.find((v) => String(v) === raw) ?? fallback;
}

type Entry = ConsoleEntry & { n: number; hint: string | null };

const toSources = (list: PlaygroundFile[]): CodeSource[] =>
  list.map((f) => ({ id: f.sourceId, language: f.language, code: f.code }));

/** The preview's sources for these files; the same code again keeps the old ones, so it starts no new run. */
const followed = (files: PlaygroundFile[]) => (old: CodeSource[]) => {
  const next = toSources(files);
  return JSON.stringify(old) === JSON.stringify(next) ? old : next;
};

export function Playground({ title, files: initial, start, onApply, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [files, setFiles] = useState(initial);
  const [active, setActive] = useState(start);
  const editors = useRef(new Map<string, CodeEditorHandle>());
  const tabs = useRef(new Map<string, HTMLButtonElement>());

  const [layout, setLayout] = useState<Layout>(() => stored(LAYOUT_KEY, ['beside', 'below'] as const, 'beside'));
  // null: as wide as the space ("Passend"); otherwise the preview's viewport width in CSS pixels
  const [width, setWidth] = useState<number | null>(() => {
    const raw = Number(localStorage.getItem(DEVICE_KEY));
    return raw > 0 ? clampWidth(raw) : null;
  });
  const [custom, setCustom] = useState(() => width !== null && !PRESETS.includes(width));
  const [draft, setDraft] = useState(width === null ? '' : String(width));
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => localStorage.setItem(LAYOUT_KEY, layout), [layout]);
  useEffect(() => {
    localStorage.setItem(DEVICE_KEY, String(width));
    if (width !== null) setDraft(String(width));
  }, [width]);
  const customWidth = (w: number) => {
    setCustom(true);
    setWidth(clampWidth(w));
  };

  const [running, setRunning] = useState(false);
  const [run, setRun] = useState(0);
  const [entries, setEntries] = useState<Entry[]>([]);
  const count = useRef(0);
  const [note, setNote] = useState('');
  const [applying, setApplying] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // the preview follows the code after a short pause; the same code again is no new run
  const [sources, setSources] = useState(() => toSources(initial));
  useEffect(() => {
    const timer = window.setTimeout(() => setSources(followed(files)), FOLLOW_MS);
    return () => window.clearTimeout(timer);
  }, [files]);
  // for what resolves later: the code as it is now
  const latest = useRef(files);
  latest.current = files;

  useEffect(() => {
    dialog.current?.showModal();
    editors.current.get(start)?.focus();
  }, [start]);

  const file = files.find((f) => f.key === active) ?? files[0];
  const dirty = files.filter(changed);

  const setCode = (key: string, code: string) =>
    setFiles((list) => list.map((f) => (f.key === key ? { ...f, code } : f)));
  const execute = () => {
    // what was typed just now, not the code of the last pause
    setSources(followed(files));
    setRunning(true);
    setRun((n) => n + 1);
  };

  const format = async () => {
    const current = files.find((f) => f.key === active);
    if (!current) return;
    try {
      const out = await formatCode(current.code, current.language);
      if (out === current.code) return setNote('Schon formatiert');
      // typed on while the formatter loaded: that is kept, nothing is replaced
      if (latest.current.find((f) => f.key === current.key)?.code !== current.code)
        return setNote('Nicht formatiert: Der Code hat sich inzwischen geändert. Bitte noch einmal formatieren.');
      editors.current.get(current.key)?.replace(out);
      setNote('Formatiert, Strg+Z im Editor macht es rückgängig');
    } catch (e) {
      setNote(
        e instanceof FormatterUnavailable
          ? 'Nicht formatiert: Das Formatieren braucht beim ersten Mal eine Verbindung.'
          : 'Nicht formatiert: Der Code enthält einen Fehler. Die Konsole oder eine fehlende Klammer zeigt oft, wo.',
      );
    }
  };

  const reset = () => {
    for (const f of files) editors.current.get(f.key)?.replace(f.original);
    setNote('Auf den Stand der Mitschrift zurückgesetzt, Strg+Z im Editor holt die Änderungen zurück');
  };

  const download = () => {
    const doc = composeDocument(toSources(files), { scripts: true });
    const url = URL.createObjectURL(new Blob([doc], { type: 'text/html' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'beispiel').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-|-$/g, '') || 'beispiel'}.html`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNote(`Gespeichert als ${a.download}: eine Datei mit HTML, CSS und JavaScript`);
  };

  const openApply = () => {
    setPicked(new Set(dirty.map((f) => f.key)));
    setApplying(true);
  };
  const apply = () => {
    const chosen = dirty.filter((f) => picked.has(f.key));
    const result = onApply(chosen);
    // a new file is a code block now: from here on it is compared with that block
    setFiles((list) =>
      list.map((f) =>
        result.applied.includes(f.key) ? { ...f, original: f.code, sourceId: result.created[f.key] ?? f.sourceId } : f,
      ),
    );
    setApplying(false);
    const names = (keys: string[]) =>
      files
        .filter((f) => keys.includes(f.key))
        .map((f) => f.label)
        .join(', ');
    setNote(
      [
        result.applied.length ? `Übernommen: ${names(result.applied)}. Strg+Z im Tag nimmt es zurück.` : '',
        result.changedMeanwhile.length
          ? `Nicht übernommen: ${names(result.changedMeanwhile)} wurde inzwischen in der Mitschrift geändert. Code kopieren und selbst einfügen.`
          : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
  };

  const close = () => (dirty.length ? setLeaving(true) : onClose());

  const log = (entry: ConsoleEntry) =>
    setEntries((list) => [
      ...list.slice(-(MAX_ENTRIES - 1)),
      { ...entry, n: count.current++, hint: entry.level === 'error' ? errorHint(entry.text) : null },
    ]);
  const jsFiles = files.filter((f) => f.language === 'javascript');
  const goTo = (entry: ConsoleEntry) => {
    const target = jsFiles.find((_, i) => scriptName(i) === entry.file);
    if (!target || !entry.line) return;
    setActive(target.key);
    // the tab is shown first, then the line is focused
    window.requestAnimationFrame(() => editors.current.get(target.key)?.focusLine(entry.line as number));
  };

  const onTabKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const at = files.findIndex((f) => f.key === active);
    const next = files[(at + (e.key === 'ArrowRight' ? 1 : files.length - 1)) % files.length];
    setActive(next.key);
    tabs.current.get(next.key)?.focus();
  };

  return (
    <dialog
      ref={dialog}
      className="lp-playground"
      data-layout={layout}
      aria-label={`Spielwiese${title ? `: ${title}` : ''}`}
      onCancel={(e) => {
        // Esc: inside a file it first leaves the editor (CodeMirror closes its search itself), then the playground
        e.preventDefault();
        const inEditor = document.activeElement?.closest('.cm-editor');
        if (inEditor) tabs.current.get(active)?.focus();
        else close();
      }}
    >
      <header className="lp-playground__head">
        <h2 className="lp-playground__title">
          <Icon name="flask" size={20} />
          <span className="lp-playground__name">Spielwiese{title ? `: ${title}` : ''}</span>
        </h2>
        <div className="lp-playground__headactions">
          <button type="button" className="lp-btn lp-btn--primary" disabled={!dirty.length} onClick={openApply}>
            <Icon name="check" size={18} />
            {/* the full name for screen readers everywhere; narrow screens show only the verb */}
            <span className="lp-playground__wide">In die Mitschrift übernehmen</span>
            <span className="lp-playground__narrow" aria-hidden="true">
              Übernehmen
            </span>
          </button>
          <button type="button" className="lp-btn lp-btn--ghost" onClick={close} aria-label="Spielwiese schließen">
            <Icon name="close" size={18} />
          </button>
        </div>
      </header>

      {applying && (
        <section className="lp-playground__confirm" aria-label="Übernehmen">
          <p>Diese Dateien in die Mitschrift übernehmen? Geänderte Codeblöcke werden ersetzt, neue kommen dazu.</p>
          <ul>
            {dirty.map((f) => (
              <li key={f.key}>
                <label>
                  <input
                    type="checkbox"
                    checked={picked.has(f.key)}
                    onChange={(e) =>
                      setPicked((old) => {
                        const next = new Set(old);
                        if (e.target.checked) next.add(f.key);
                        else next.delete(f.key);
                        return next;
                      })
                    }
                  />
                  {f.label} {f.sourceId ? '(geändert)' : '(neu)'}
                </label>
              </li>
            ))}
          </ul>
          <div className="lp-playground__confirmactions">
            <button type="button" className="lp-btn lp-btn--primary" disabled={!picked.size} onClick={apply}>
              Übernehmen
            </button>
            <button type="button" className="lp-btn" onClick={() => setApplying(false)}>
              Abbrechen
            </button>
          </div>
        </section>
      )}
      {leaving && (
        <section className="lp-playground__confirm" aria-label="Schließen">
          <p>Die Änderungen sind nicht in der Mitschrift. Verwerfen und schließen?</p>
          <div className="lp-playground__confirmactions">
            <button type="button" className="lp-btn" onClick={onClose}>
              Verwerfen
            </button>
            <button type="button" className="lp-btn lp-btn--primary" onClick={() => setLeaving(false)} autoFocus>
              Weiter ausprobieren
            </button>
          </div>
        </section>
      )}

      <div className="lp-playground__body">
        <section className="lp-playground__code" aria-label="Code">
          <div className="lp-playground__bar">
            <div className="lp-playground__tabs" role="tablist" aria-label="Dateien">
              {files.map((f) => (
                <button
                  key={f.key}
                  ref={(el) => {
                    if (el) tabs.current.set(f.key, el);
                    else tabs.current.delete(f.key);
                  }}
                  type="button"
                  role="tab"
                  id={`lp-tab-${f.key}`}
                  aria-selected={f.key === active}
                  aria-controls={`lp-file-${f.key}`}
                  tabIndex={f.key === active ? 0 : -1}
                  className="lp-playground__tab"
                  onClick={() => setActive(f.key)}
                  onKeyDown={onTabKey}
                >
                  {f.label}
                  {changed(f) && <span className="lp-playground__dot" title="geändert" />}
                </button>
              ))}
            </div>
            <div className="lp-playground__tools">
              <button type="button" className="lp-btn lp-btn--ghost lp-btn--small" onClick={() => void format()}>
                <Icon name="format" size={16} />
                Formatieren
              </button>
              <button
                type="button"
                className="lp-btn lp-btn--ghost lp-btn--small"
                onClick={() => void copyText(file.code).then(() => setNote(`${file.label} kopiert`))}
              >
                <Icon name="copy" size={16} />
                Kopieren
              </button>
              <button type="button" className="lp-btn lp-btn--ghost lp-btn--small" onClick={reset}>
                <Icon name="reset" size={16} />
                Zurücksetzen
              </button>
              <button type="button" className="lp-btn lp-btn--ghost lp-btn--small" onClick={download}>
                <Icon name="download" size={16} />
                Als Datei speichern
              </button>
            </div>
          </div>
          {files.map((f) => (
            <div
              key={f.key}
              id={`lp-file-${f.key}`}
              role="tabpanel"
              aria-labelledby={`lp-tab-${f.key}`}
              className="lp-playground__file"
              hidden={f.key !== active}
            >
              <CodeEditor
                ref={(h) => {
                  if (h) editors.current.set(f.key, h);
                  else editors.current.delete(f.key);
                }}
                language={f.language}
                value={f.code}
                label={`${f.label} bearbeiten`}
                onChange={(code) => setCode(f.key, code)}
                onRun={execute}
                onFormat={() => void format()}
              />
            </div>
          ))}
          {note && (
            <p className="lp-playground__note" role="status">
              {note}
            </p>
          )}
        </section>

        <section className="lp-playground__result" aria-label="Ergebnis">
          <div className="lp-playground__bar">
            <button
              type="button"
              className={`lp-btn lp-btn--small${running ? '' : ' lp-btn--primary'}`}
              onClick={running ? () => setRunning(false) : execute}
              title="Strg+Enter"
            >
              <Icon name={running ? 'stop' : 'play'} size={16} />
              <StableLabel text={running ? 'Stopp' : 'Ausführen'} options={RUN_LABELS} />
            </button>
            <button
              type="button"
              className="lp-btn lp-btn--ghost lp-btn--small lp-playground__layout"
              aria-pressed={layout === 'below'}
              onClick={() => setLayout(layout === 'beside' ? 'below' : 'beside')}
              title="Code und Vorschau nebeneinander oder untereinander"
            >
              <Icon name={layout === 'beside' ? 'columns' : 'rows'} size={16} />
              <StableLabel text={layout === 'beside' ? 'Nebeneinander' : 'Untereinander'} options={LAYOUT_LABELS} />
            </button>
            <fieldset className="lp-playground__devices">
              <legend>Breite</legend>
              <span className="lp-playground__seg">
                <label className="lp-playground__device">
                  <input
                    type="radio"
                    name="breite"
                    checked={width === null}
                    onChange={() => {
                      setCustom(false);
                      setWidth(null);
                    }}
                  />
                  Passend
                </label>
                {PRESETS.map((w) => (
                  <label key={w} className="lp-playground__device">
                    <input
                      type="radio"
                      name="breite"
                      checked={!custom && width === w}
                      onChange={() => {
                        setCustom(false);
                        setWidth(w);
                      }}
                    />
                    {w}
                  </label>
                ))}
                <label className="lp-playground__device">
                  <input
                    type="radio"
                    name="breite"
                    checked={custom}
                    onChange={() => customWidth(width ?? shown?.width ?? PRESETS[1])}
                  />
                  Eigene
                </label>
              </span>
              {custom && (
                <label className="lp-playground__custom">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={MIN_WIDTH}
                    max={MAX_WIDTH}
                    value={draft}
                    name="eigene-breite"
                    aria-label="Eigene Breite in Pixeln"
                    onChange={(e) => {
                      setDraft(e.target.value);
                      // only a complete width counts; while typing "1200", the "1" and "12" are skipped
                      const n = Number(e.target.value);
                      if (n >= MIN_WIDTH && n <= MAX_WIDTH) setWidth(Math.round(n));
                    }}
                    onBlur={() => setDraft(String(width))}
                  />
                  px
                </label>
              )}
            </fieldset>
            <span className="lp-playground__shown" aria-live="off">
              {shown && `${shown.width} px${shown.scale < 1 ? ` · ${Math.round(shown.scale * 100)} %` : ''}`}
            </span>
          </div>
          <div className="lp-playground__frame">
            <PreviewFrame
              sources={sources}
              scripts={running}
              run={run}
              width={width}
              onResize={customWidth}
              onShown={setShown}
              title="Vorschau der Spielwiese"
              onRun={() => setEntries([])}
              onLog={log}
              onHalt={(why) => {
                setRunning(false);
                log({ level: 'error', text: HALT_TEXT[why] });
              }}
            />
          </div>
          {!running && sources.some((s) => s.language === 'javascript' && s.code.trim()) && (
            <p className="lp-playground__hint">
              JavaScript läuft erst nach „Ausführen“ (Strg+Enter), danach bei jeder Änderung neu.
            </p>
          )}
          <section className="lp-playground__console" aria-label="Konsole">
            <div className="lp-playground__consolehead">
              <h3>Konsole</h3>
              <button
                type="button"
                className="lp-btn lp-btn--ghost lp-btn--small"
                onClick={() => setEntries([])}
                disabled={!entries.length}
              >
                Leeren
              </button>
            </div>
            <ol className="lp-playground__entries" aria-live="polite">
              {entries.map((e) => (
                <li key={e.n} data-level={e.level}>
                  {e.line && e.file ? (
                    <button type="button" className="lp-playground__line" onClick={() => goTo(e)}>
                      {jsFiles.length > 1 ? `${e.file}, ` : ''}Zeile {e.line}
                    </button>
                  ) : null}
                  <span className="lp-playground__text">{e.text}</span>
                  {e.hint && <span className="lp-playground__errhint">{e.hint}</span>}
                </li>
              ))}
            </ol>
          </section>
        </section>
      </div>
    </dialog>
  );
}
