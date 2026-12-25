// The frame that shows a preview (ADR 0006). Without JavaScript: sandbox="" and srcdoc, so the browser runs no
// script at all. With JavaScript: a new frame from /sandbox.html for every run, sandboxed without
// allow-same-origin, that gets its document by postMessage and answers only with plain messages.
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type CodeSource, composeDocument } from '../../../shared/playground.ts';
import { APP_NAME } from '../../../shared/product.ts';
import { type FrameMessage, MAX_MESSAGES, shimScript } from './sandboxShim.ts';

export type ConsoleEntry = { level: 'log' | 'info' | 'warn' | 'error'; text: string; file?: string; line?: number };

// on top of the app's own policy, which a srcdoc frame inherits: nothing from outside, not even pictures
const STATIC_POLICY =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:; media-src data: blob:">';

/** The document of a preview without JavaScript: the same for the block, the playground and the printout. */
export const staticDocument = (sources: CodeSource[]) =>
  composeDocument(sources, { scripts: false, head: STATIC_POLICY });

/** The document of a run: every loop guarded, the shim first. Loads the parser only when JavaScript runs. */
async function scriptDocument(sources: CodeSource[]): Promise<string> {
  const { GUARD, guardHtmlScripts, guardLoops } = await import('./loopGuard.ts');
  const guarded = sources.map((s) =>
    s.language === 'javascript'
      ? { ...s, code: guardLoops(s.code) }
      : s.language === 'html'
        ? { ...s, code: guardHtmlScripts(s.code) }
        : s,
  );
  return composeDocument(guarded, { scripts: true, head: shimScript(GUARD) });
}

const LEVELS = new Set(['log', 'info', 'warn', 'error']);
const FILE = /^script(?:-\d+)?\.js$/;

/** Only messages of the expected shape count; anything else from the frame is dropped. */
function frameMessage(data: unknown): FrameMessage | null {
  if (!data || typeof data !== 'object') return null;
  const m = data as Record<string, unknown>;
  if (m.lp !== 1) return null;
  if (m.kind === 'ready') return { lp: 1, kind: 'ready', guarded: m.guarded === true };
  if (m.kind === 'beat' || m.kind === 'idle') return { lp: 1, kind: m.kind };
  if (m.kind !== 'log' || typeof m.text !== 'string' || !LEVELS.has(String(m.level))) return null;
  return {
    lp: 1,
    kind: 'log',
    level: m.level as ConsoleEntry['level'],
    text: m.text.slice(0, 2000),
    file: typeof m.file === 'string' && FILE.test(m.file) ? m.file : undefined,
    line: Number.isInteger(m.line) && (m.line as number) > 0 ? (m.line as number) : undefined,
  };
}

const HANG_MS = 3000;
// the shim stops sending after MAX_MESSAGES, but the user's code can post to the app directly: what goes beyond
// this, besides a heartbeat at most every 250 ms, stops the run
const MESSAGE_BUDGET = MAX_MESSAGES + 20;

// A stopped frame's script keeps running in the browser, and Edge may give the next frame of a run the same busy
// process (measured; a reload helps or not, depending on what ran before): that run never says "ready". Reloading
// loses nothing, drafts are kept (DaySync); restarting the browser always frees it.
let stoppedInThisPage = false;

// JavaScript runs only where the frame is its own process: there a hanging script cannot block the notes. Measured
// sandbox.html keeps itself busy for 500 ms on request. In one process the app's timer and that work run one after the
// other, so either the timer is at least 500 ms late or the frame's answer comes at least 500 ms after the timer (or
// before it). Only the app's own clock is used. Measured in Edge: own process passes, without site isolation not.
// Only a pass is kept for the page; a failed or unclear check is repeated next run.
let ownProcess = false;
const TIMER_MS = 150;
const BELOW_BUSY_MS = 450;

/** Why no JavaScript runs in this browser at all: no Trusted Types, or the frame shares the app's process. */
export type Off = 'unsupported' | 'shared';
export const OFF_TEXT: Record<Off, string> = {
  unsupported:
    'JavaScript ist in diesem Browser abgeschaltet: Ihm fehlt eine Sicherheitssperre, die die Spielwiese braucht (Trusted Types).',
  shared: `JavaScript ist in diesem Browser abgeschaltet: Er führt die Vorschau im selben Prozess wie ${APP_NAME} aus, ein hängendes Skript würde die Mitschrift blockieren.`,
};
const hasTrustedTypes = () =>
  typeof window !== 'undefined' &&
  typeof (window as { trustedTypes?: { createPolicy?: unknown } }).trustedTypes?.createPolicy === 'function';

/** Why a run was stopped: no heartbeat (hang) or too many messages (flood). */
export type Halt = 'hang' | 'flood';
/** the run button's two states; both hold the same width (StableLabel) */
export const RUN_LABELS = ['Ausführen', 'Stopp'];

export const HALT_TEXT: Record<Halt, string> = {
  hang: 'Angehalten: Das Skript hat 3 Sekunden lang nicht mehr reagiert.',
  flood: 'Angehalten: Das Skript hat zu viele Nachrichten geschickt.',
};

/** the narrowest and widest preview the playground offers, in CSS pixels */
export const MIN_WIDTH = 240;
export const MAX_WIDTH = 2560;
export const clampWidth = (w: number) => Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w)));

/** what the preview shows: its real width (media queries see this one) and how far it is scaled down */
export type Shown = { width: number; scale: number };

type Props = {
  sources: CodeSource[];
  /** run JavaScript; `run` starts it again (the "Ausführen" button) */
  scripts: boolean;
  run?: number;
  /** a device width in CSS pixels; the frame is scaled down when the space is narrower */
  width?: number | null;
  /** shows a handle at the right edge that changes the width by dragging (mouse, touch) or arrow keys */
  onResize?: (width: number) => void;
  onShown?: (shown: Shown) => void;
  title: string;
  onLog?: (entry: ConsoleEntry) => void;
  /** a new run began: the console of the old one no longer applies */
  onRun?: () => void;
  /** no heartbeat for 3 s, or too many messages: the frame was removed */
  onHalt?: (why: Halt) => void;
};

export function PreviewFrame({
  sources,
  scripts,
  run = 0,
  width = null,
  onResize,
  onShown,
  title,
  onLog,
  onRun,
  onHalt,
}: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; width: number; scale: number } | null>(null);
  const [scriptDoc, setScriptDoc] = useState<{ doc: string; key: number } | null>(null);
  const [halt, setHalt] = useState<Halt | Off | 'failed' | 'busy' | 'srcdoc' | null>(null);
  const staticDoc = useMemo(() => (scripts ? '' : staticDocument(sources)), [scripts, sources]);
  const handlers = useRef({ onLog, onRun, onHalt });
  handlers.current = { onLog, onRun, onHalt };

  // every change of the code or a new "Ausführen" is a new frame: no state of the old run survives
  // biome-ignore lint/correctness/useExhaustiveDependencies: `run` is the request for a new run itself
  useEffect(() => {
    if (!scripts) return setScriptDoc(null);
    if (!hasTrustedTypes()) {
      setScriptDoc(null);
      return setHalt('unsupported');
    }
    // the frame's policy keeps srcdoc empty in everything the code writes; in the code itself it would need a parser
    // to tell an attribute from a word in a script, so such code does not run (sandbox.html)
    if (sources.some((s) => /srcdoc/i.test(s.code))) {
      setScriptDoc(null);
      return setHalt('srcdoc');
    }
    let current = true;
    scriptDocument(sources).then(
      (doc) => {
        if (!current) return;
        setHalt(null);
        handlers.current.onRun?.();
        setScriptDoc((old) => ({ doc, key: (old?.key ?? 0) + 1 }));
      },
      // the loop guard is loaded on the first run (or while idle, see DayEditor); offline before that it is missing
      (err: unknown) => {
        if (!current) return;
        if (!(err instanceof TypeError)) throw err;
        setHalt('failed');
      },
    );
    return () => {
      current = false;
    };
  }, [scripts, sources, run]);

  useEffect(() => {
    if (!scriptDoc) return;
    let lastBeat = performance.now();
    // the shim's heartbeat comes every 500 ms; measured against the last heartbeat, not against console output
    let lastHeartbeat = 0;
    let ready = false;
    let used = 0;
    let stopped = false;
    let tries = 0;
    let measuring = false;
    let sent = 0;
    let fired: number | null = null;
    let timer = 0;
    const measure = (win: Window) => {
      tries++;
      fired = null;
      measuring = true;
      sent = performance.now();
      timer = window.setTimeout(() => {
        fired = performance.now();
      }, TIMER_MS);
      win.postMessage({ lp: 1, kind: 'busy' }, '*');
    };
    const off = (why: Off) => {
      stopped = true;
      window.clearInterval(watch);
      setScriptDoc(null);
      setHalt(why);
    };
    const stop = (why: Halt) => {
      stopped = true;
      stoppedInThisPage = true;
      window.clearInterval(watch);
      setHalt(why);
      handlers.current.onHalt?.(why);
    };
    const onMessage = (e: MessageEvent) => {
      const win = frame.current?.contentWindow;
      if (stopped || !win || e.source !== win) return;
      const m = frameMessage(e.data);
      const now = performance.now();
      const freeBeat = m?.kind === 'beat' && now - lastHeartbeat >= 250;
      if (m?.kind === 'beat') lastHeartbeat = now;
      if (!freeBeat && ++used > MESSAGE_BUDGET) return stop('flood');
      if (!m) return;
      lastBeat = now;
      if (m.kind === 'ready') {
        // the document goes out once; a forged second "ready" gets nothing
        if (ready) return;
        ready = true;
        if (!m.guarded) return off('unsupported');
        if (ownProcess) win.postMessage(scriptDoc.doc, '*');
        else measure(win);
      } else if (m.kind === 'idle') {
        if (!measuring) return;
        measuring = false;
        window.clearTimeout(timer);
        const inside = fired !== null && fired - sent < BELOW_BUSY_MS && now - fired < BELOW_BUSY_MS;
        // once more, in case the app itself was busy at that moment
        if (!inside && tries < 2) return measure(win);
        if (!inside) return off('shared');
        ownProcess = true;
        win.postMessage(scriptDoc.doc, '*');
      } else if (m.kind === 'log')
        handlers.current.onLog?.({ level: m.level, text: m.text, file: m.file, line: m.line });
    };
    window.addEventListener('message', onMessage);
    // a frame that stops answering is removed; this works where the browser runs it in its own process
    const watch = window.setInterval(() => {
      if (performance.now() - lastBeat > HANG_MS) {
        // never ready: the page for runs did not load (offline before the first run), nothing hangs
        if (!ready) {
          window.clearInterval(watch);
          return setHalt(stoppedInThisPage ? 'busy' : 'failed');
        }
        stop('hang');
      }
    }, 1000);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(watch);
      window.clearTimeout(timer);
    };
  }, [scriptDoc]);

  // a device width wider than the space: scaled down (data-scale, for the tests). The frame itself keeps the
  // device width, so the code inside sees exactly that viewport and its media queries apply to it.
  const [shown, setShown] = useState<Shown>({ width: width ?? 0, scale: 1 });
  const shownRef = useRef(onShown);
  shownRef.current = onShown;
  // before the browser paints: a new width never shows for a frame with the old scale
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const space = el.clientWidth - (handle.current?.offsetWidth ?? 0);
      const next = width ? { width, scale: Math.min(1, space / width) } : { width: space, scale: 1 };
      setShown((old) => (old.width === next.width && old.scale === next.scale ? old : next));
      shownRef.current?.(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [width]);
  const scale = shown.scale;
  // the width asked for counts at once; `shown` follows only after the next measurement
  const current = width ?? shown.width;

  const resize = (next: number) => onResize?.(clampWidth(next));
  const startDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, width: current, scale };
  };
  // pointer capture keeps the moves here while the pointer is over the frame; a scaled preview moves in its own pixels
  const moveDrag = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d) resize(d.width + (e.clientX - d.x) / d.scale);
  };
  const keyResize = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 100 : 10;
    const by = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step }[e.key];
    if (by === undefined) return;
    e.preventDefault();
    resize(current + by);
  };

  const sized = width ? ({ '--lp-frame-width': `${width}px`, '--lp-frame-scale': scale } as CSSProperties) : undefined;
  return (
    <div className={`lp-frame${width ? ' is-sized' : ''}`} ref={box} style={sized} data-scale={scale.toFixed(2)}>
      <div className="lp-frame__stage">
        {halt === 'failed' && scripts ? (
          <p className="lp-frame__hung" role="status">
            JavaScript startet nicht: Ohne Verbindung fehlt die Seite für das Ausführen. Einmal mit Verbindung
            ausführen, danach geht es auch offline.
          </p>
        ) : halt === 'busy' && scripts ? (
          <div className="lp-frame__hung" role="status">
            <p>
              JavaScript startet nicht: Der Browser ist wahrscheinlich noch mit dem angehaltenen Skript beschäftigt. Die
              Mitschrift ist gespeichert. Seite neu laden; hilft das nicht, den Browser schließen und neu öffnen.
            </p>
            <button type="button" className="lp-btn" onClick={() => window.location.reload()}>
              Seite neu laden
            </button>
          </div>
        ) : (halt === 'unsupported' || halt === 'shared') && scripts ? (
          <p className="lp-frame__hung" role="status">
            {OFF_TEXT[halt]} HTML und CSS zeigt die Vorschau weiter, die Mitschrift ist davon nicht betroffen.
          </p>
        ) : halt === 'srcdoc' && scripts ? (
          <p className="lp-frame__hung" role="status">
            JavaScript startet nicht: Der Code enthält srcdoc. Eingebettete Seiten sind in der Spielwiese gesperrt, weil
            sie am Netzschutz vorbei senden könnten. Ohne srcdoc läuft der Code.
          </p>
        ) : halt === 'hang' || halt === 'flood' ? (
          <p className="lp-frame__hung" role="status">
            {HALT_TEXT[halt]} Code ändern und erneut ausführen.
          </p>
        ) : scripts ? (
          scriptDoc && (
            <iframe
              key={scriptDoc.key}
              ref={frame}
              title={title}
              src={__SANDBOX_URL__}
              sandbox="allow-scripts allow-forms"
              referrerPolicy="no-referrer"
            />
          )
        ) : (
          <iframe ref={frame} title={title} sandbox="" srcDoc={staticDoc} referrerPolicy="no-referrer" />
        )}
      </div>
      {onResize && (
        // biome-ignore lint/a11y/useSemanticElements: a draggable splitter; <hr> can take neither focus nor pointer events
        <div
          ref={handle}
          className="lp-frame__handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="Breite der Vorschau"
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={MAX_WIDTH}
          aria-valuenow={current}
          aria-valuetext={`${current} Pixel`}
          tabIndex={0}
          title="Ziehen oder Pfeiltasten: Breite ändern (mit Umschalt in 100er-Schritten)"
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={keyResize}
        />
      )}
    </div>
  );
}
