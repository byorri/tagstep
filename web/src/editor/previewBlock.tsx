// The live preview block (ADR 0006): shows the HTML, CSS and JavaScript code blocks of its section. It has no text
// of its own; while code above or beside it is typed, it follows after a short pause. JavaScript runs only after
// "Ausführen" and only until "Stopp" or the day is left: a day opened, restored or imported never runs a script.
import { createReactBlockSpec, useEditorChange } from '@blocknote/react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { PREVIEW_HEIGHT, PREVIEW_HEIGHTS } from '../../../shared/document.ts';
import { LANGUAGE_LABELS, sectionOf, WEB_LANGUAGES } from '../../../shared/playground.ts';
import { Icon } from '../components/Icon.tsx';
import { StableLabel } from '../components/StableLabel.tsx';
import { openPlayground } from '../lib/events.ts';
import { type ConsoleEntry, PreviewFrame, RUN_LABELS } from '../playground/PreviewFrame.tsx';
import { documentOf } from './documentOf.ts';

const FOLLOW_MS = 300;
const SHOWN_ENTRIES = 3;

/** JavaScript in the section: a JavaScript block, or a script or an event attribute in the HTML. */
const hasScript = (sources: { language: string; code: string }[]) =>
  sources.some(
    (s) => s.language === 'javascript' || (s.language === 'html' && /<script\b|\son[a-z]+\s*=/i.test(s.code)),
  );

type Section = ReturnType<typeof sectionOf>;
const sameSection = (a: Section, b: Section) => JSON.stringify(a) === JSON.stringify(b);

// biome-ignore lint/suspicious/noExplicitAny: the block is rendered by the app's editor (schema.tsx)
function PreviewBlock({ editor, id, height }: { editor: any; id: string; height: number }) {
  const read = () => sectionOf(documentOf(editor), id);
  const [section, setSection] = useState<Section>(read);
  const timer = useRef(0);
  useEditorChange(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSection((old) => (sameSection(old, read()) ? old : read())), FOLLOW_MS);
  }, editor);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const [running, setRunning] = useState(false);
  const [run, setRun] = useState(0);
  const [log, setLog] = useState<ConsoleEntry[]>([]);
  const sources = section?.sources ?? [];
  const scripts = hasScript(sources);
  const languages = WEB_LANGUAGES.filter((l) => sources.some((s) => s.language === l)).map((l) => LANGUAGE_LABELS[l]);
  const what = languages.length
    ? `${languages.join(', ').replace(/, ([^,]*)$/, ' und $1')}${section?.title ? ` aus „${section.title}“` : ' aus diesem Abschnitt'}`
    : '';
  const keep = (e: { preventDefault: () => void }) => e.preventDefault(); // the cursor stays where it was

  const nextHeight = () => {
    const at = PREVIEW_HEIGHTS.findIndex((h) => h >= height);
    const next = PREVIEW_HEIGHTS[(at + 1) % PREVIEW_HEIGHTS.length] ?? PREVIEW_HEIGHT;
    editor.updateBlock(id, { props: { height: at < 0 ? PREVIEW_HEIGHTS[0] : next } });
  };

  return (
    <div
      className="lp-preview"
      contentEditable={false}
      style={{ '--lp-preview-height': `${height}px` } as CSSProperties}
    >
      <div className="lp-preview__bar">
        <span className="lp-preview__label">
          <Icon name="preview" size={16} />
          Live-Vorschau
        </span>
        <span className="lp-preview__what">{what}</span>
        <span className="lp-preview__actions">
          {scripts && (
            <button
              type="button"
              className="lp-preview__btn"
              aria-pressed={running}
              onMouseDown={keep}
              onClick={() => {
                if (running) setRunning(false);
                else {
                  setRunning(true);
                  setRun((n) => n + 1);
                }
              }}
            >
              <Icon name={running ? 'stop' : 'play'} size={16} />
              <StableLabel text={running ? 'Stopp' : 'Ausführen'} options={RUN_LABELS} />
            </button>
          )}
          <button
            type="button"
            className="lp-preview__btn"
            onMouseDown={keep}
            onClick={nextHeight}
            title="Höhe der Vorschau: klein, mittel, groß"
          >
            <Icon name="height" size={16} />
            Höhe
          </button>
          <button type="button" className="lp-preview__btn" onMouseDown={keep} onClick={() => openPlayground(id)}>
            <Icon name="flask" size={16} />
            Ausprobieren
          </button>
        </span>
      </div>
      {sources.length ? (
        <PreviewFrame
          sources={sources}
          scripts={running}
          run={run}
          title={`Live-Vorschau${section?.title ? `: ${section.title}` : ''}`}
          onRun={() => setLog([])}
          onLog={(entry) => setLog((old) => [...old.slice(-(SHOWN_ENTRIES - 1)), entry])}
          onHalt={() => setRunning(false)}
        />
      ) : (
        <p className="lp-preview__empty">
          Noch kein HTML, CSS oder JavaScript in diesem Abschnitt. Codeblöcke darüber, darunter oder daneben erscheinen
          hier, bis zur nächsten Überschrift.
        </p>
      )}
      {scripts && !running && <p className="lp-preview__note">JavaScript läuft erst nach „Ausführen“.</p>}
      {running && log.length > 0 && (
        <ol className="lp-preview__log" aria-live="polite">
          {log.map((entry, i) => (
            // the last few lines of output, as text; the playground shows all of them
            // biome-ignore lint/suspicious/noArrayIndexKey: entries have no identity, only their place
            <li key={i} data-level={entry.level}>
              {entry.line ? `Zeile ${entry.line}: ` : ''}
              {entry.text}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export const createCodePreview = createReactBlockSpec(
  { type: 'codePreview', propSchema: { height: { default: PREVIEW_HEIGHT } }, content: 'none' },
  {
    render: (props) => (
      <PreviewBlock editor={props.editor} id={props.block.id} height={Number(props.block.props.height)} />
    ),
  },
);
