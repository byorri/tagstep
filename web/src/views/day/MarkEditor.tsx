// "Markieren": draw rectangles, arrows, text … over a picture. Only the list of shapes is kept (in the image
// block), the picture file stays as it is. Every change is one step: the list is replaced as a whole.
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import {
  bounds,
  fromView,
  MARK_COLORS,
  MARK_WIDTHS,
  MAX_PEN_POINTS,
  MAX_SHAPES,
  MAX_TEXT,
  type Point,
  parseAnnotations,
  type ShapeType,
  serializeAnnotations,
  shapeSvg,
  textSize,
  toView,
  VIEW_W,
  type ViewShape,
  viewHeight,
} from '../../../../shared/annotations.ts';

type Tool = 'select' | ShapeType;
const TOOLS: [Tool, string, string][] = [
  ['select', 'Auswählen', 'V'],
  ['rect', 'Rechteck', 'R'],
  ['ellipse', 'Ellipse', 'E'],
  ['arrow', 'Pfeil', 'A'],
  ['line', 'Linie', 'L'],
  ['pen', 'Freihand', 'P'],
  ['marker', 'Textmarker', 'M'],
  ['text', 'Text', 'T'],
];
const ICONS: Record<Tool, string> = {
  select:
    '<path d="M5 3l14 8-6 1.5L10 19z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  rect: '<rect x="4" y="6" width="16" height="12" rx="1" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="8.5" ry="6" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  arrow:
    '<path d="M4 20L19 5M19 5h-7M19 5v7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  line: '<path d="M4 20L20 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  pen: '<path d="M3 17c3-6 5 2 8-4s5-3 7-8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  marker:
    '<rect x="3" y="9" width="18" height="7" rx="1" fill="currentColor" opacity=".35"/><path d="M3 12.5h18" stroke="currentColor" stroke-width="1.2"/>',
  text: '<path d="M5 6h14M12 6v13" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
};
const LABEL = Object.fromEntries(TOOLS.map(([id, label]) => [id, label])) as Record<Tool, string>;
const WIDTHS = MARK_WIDTHS.map(([w, label]) => [w * VIEW_W, label] as const);
const HIGHLIGHT = MARK_COLORS[3][0]; // the marker starts yellow when red is chosen
const MIN_SIZE = 6; // a tap is no shape

type Drag =
  | { kind: 'new' }
  | { kind: 'move'; from: Point; base: ViewShape[]; moved: boolean }
  | { kind: 'handle'; h: string; base: ViewShape[] };

function selectionSvg(s: ViewShape): string {
  const [x1, y1, x2, y2] = bounds(s);
  const pad = 6;
  const height = (s.type === 'text' ? textSize(s) : y2 - y1) + 2 * pad;
  const handles: [Point, string][] =
    s.type === 'line' || s.type === 'arrow'
      ? s.pts.map((p, k) => [p, String(k)])
      : s.type === 'pen' || s.type === 'text'
        ? []
        : [
            [[x2, y2], 'se'],
            [[x1, y1], 'nw'],
          ];
  return (
    `<rect x="${x1 - pad}" y="${y1 - pad}" width="${x2 - x1 + 2 * pad}" height="${height}" fill="none" stroke="#0a6b73" stroke-dasharray="6 4" stroke-width="1.5" pointer-events="none"/>` +
    handles
      .map(
        ([[hx, hy], k]) =>
          `<rect x="${hx - 9}" y="${hy - 9}" width="18" height="18" rx="3" fill="#fff" stroke="#0a6b73" stroke-width="2" data-h="${k}" style="cursor:nwse-resize"/>`,
      )
      .join('')
  );
}

function drawing(shapes: ViewShape[], sel: number | null): string {
  return shapes
    .map((s, i) => {
      const own = shapeSvg(s, ` data-i="${i}"`);
      // a wide invisible outline makes thin shapes easy to hit, also with a finger
      const hit =
        s.type === 'text' || s.type === 'marker'
          ? ''
          : shapeSvg(
              { ...s, color: MARK_COLORS[0][0], width: Math.max(24, s.width + 16) },
              ` data-i="${i}" stroke-opacity="0"`,
            );
      return own + hit + (i === sel ? selectionSvg(s) : '');
    })
    .join('');
}

export function MarkEditor({
  src,
  alt,
  value,
  onDone,
}: {
  src: string;
  alt: string;
  value: string;
  onDone: (value: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [aspect, setAspect] = useState<number | null>(null);
  const h = aspect ? viewHeight(aspect) : 0;
  const [history, setHistory] = useState<{ list: ViewShape[][]; at: number }>({ list: [[]], at: 0 });
  const [shapes, setShapesState] = useState<ViewShape[]>([]); // also holds the shape being drawn
  // pointer events come faster than React draws: they read and write the latest list here
  const live = useRef<ViewShape[]>([]);
  const setShapes = (next: ViewShape[]) => {
    live.current = next;
    setShapesState(next);
  };
  const [tool, setTool] = useState<Tool>('rect');
  const [color, setColor] = useState<string>(MARK_COLORS[0][0]);
  const [width, setWidth] = useState<number>(WIDTHS[1][0]);
  const [sel, setSel] = useState<number | null>(null);
  const [peek, setPeek] = useState(false);
  const [typing, setTyping] = useState<Point | null>(null);
  const [status, setStatus] = useState('');
  const drag = useRef<Drag | null>(null);
  const textInput = useRef<HTMLInputElement>(null);
  const typingAt = useRef<Point | null>(null); // Enter and the blur that follows must not add the text twice

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (!status) return;
    const t = window.setTimeout(() => setStatus(''), 2000);
    return () => window.clearTimeout(t);
  }, [status]);
  useEffect(() => {
    if (typing) textInput.current?.focus();
  }, [typing]);

  const loaded = (img: HTMLImageElement) => {
    if (aspect || !img.naturalWidth) return;
    const a = img.naturalHeight / img.naturalWidth;
    const start = parseAnnotations(value)?.shapes.map((s) => toView(s, viewHeight(a))) ?? [];
    setAspect(a);
    setShapes(start);
    setHistory({ list: [start], at: 0 });
  };

  const commit = (next: ViewShape[]) => {
    setHistory((hs) => ({ list: [...hs.list.slice(0, hs.at + 1), next], at: hs.at + 1 }));
    setShapes(next);
  };
  const change = (fn: (s: ViewShape) => ViewShape) => {
    if (sel === null) return;
    commit(shapes.map((s, i) => (i === sel ? fn(s) : s)));
  };
  const goto = (at: number) => {
    if (at < 0 || at >= history.list.length) return;
    setHistory({ ...history, at });
    setShapes(history.list[at]);
    setSel(null);
  };
  const remove = () => {
    if (sel === null) return;
    commit(shapes.filter((_, i) => i !== sel));
    setSel(null);
    setStatus('Gelöscht. Strg+Z holt es zurück.');
  };
  const finish = () => {
    if (!aspect) return onDone(value); // the picture did not load: nothing could change
    onDone(serializeAnnotations({ aspect, shapes: history.list[history.at].map((s) => fromView(s, h)) }));
  };
  const pick = (t: Tool) => {
    setTool(t);
    setSel(null);
  };

  // the pointer stays captured outside the picture; a point there is pulled back to its edge
  const point = (e: PointerEvent): Point => {
    const r = (svg.current as SVGSVGElement).getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * VIEW_W;
    const y = ((e.clientY - r.top) / r.height) * h;
    return [Math.min(VIEW_W, Math.max(0, x)), Math.min(h, Math.max(0, y))];
  };
  const full = () => {
    if (live.current.length < MAX_SHAPES) return false;
    setStatus(`Höchstens ${MAX_SHAPES} Markierungen je Bild. Zum Weitermachen eine löschen.`);
    return true;
  };
  /** keyboard way to pick a shape: the next one in drawing order, announced with its kind */
  const selectNext = () => {
    if (!shapes.length) return setStatus('Noch keine Markierung');
    const i = sel === null ? 0 : (sel + 1) % shapes.length;
    setTool('select');
    setSel(i);
    setStatus(
      `${LABEL[shapes[i].type]} ${i + 1} von ${shapes.length} ausgewählt. Pfeiltasten verschieben, Entf löscht.`,
    );
  };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (!h) return;
    e.preventDefault(); // keeps the focus where it is, e.g. in a new text field
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    const data = (e.target as SVGElement).dataset;
    if (data.h !== undefined && sel !== null) {
      drag.current = { kind: 'handle', h: data.h, base: shapes };
      return;
    }
    if (data.i !== undefined && tool === 'select') {
      setSel(Number(data.i));
      drag.current = { kind: 'move', from: p, base: shapes, moved: false };
      return;
    }
    setSel(null);
    if (tool === 'select') return;
    if (full()) return;
    if (tool === 'text') {
      typingAt.current = p;
      return setTyping(p);
    }
    const c = tool === 'marker' && color === MARK_COLORS[0][0] ? HIGHLIGHT : color;
    setShapes([...shapes, { type: tool, color: c, width, pts: tool === 'pen' ? [p] : [p, p] }]);
    drag.current = { kind: 'new' };
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    const shapes = live.current;
    if (d.kind === 'new') {
      const last = shapes[shapes.length - 1];
      if (last.type === 'pen') {
        const [lx, ly] = last.pts[last.pts.length - 1];
        // a fast pointer sends many points close together; they add nothing visible
        if (last.pts.length >= MAX_PEN_POINTS || Math.hypot(p[0] - lx, p[1] - ly) < 2) return;
      }
      const pts: Point[] = last.type === 'pen' ? [...last.pts, p] : [last.pts[0], p];
      setShapes([...shapes.slice(0, -1), { ...last, pts }]);
    } else if (d.kind === 'move' && sel !== null) {
      const dx = p[0] - d.from[0];
      const dy = p[1] - d.from[1];
      d.moved = true;
      setShapes(d.base.map((s, i) => (i === sel ? { ...s, pts: s.pts.map(([x, y]) => [x + dx, y + dy]) } : s)));
    } else if (d.kind === 'handle' && sel !== null) {
      const base = d.base[sel];
      let pts: Point[];
      if (base.type === 'line' || base.type === 'arrow') pts = base.pts.map((q, k) => (String(k) === d.h ? p : q));
      else {
        const [x1, y1, x2, y2] = bounds(base);
        pts = d.h === 'se' ? [[x1, y1], p] : [p, [x2, y2]];
      }
      setShapes(d.base.map((s, i) => (i === sel ? { ...s, pts } : s)));
    }
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const shapes = live.current;
    if (d.kind === 'new') {
      const s = shapes[shapes.length - 1];
      const [x1, y1, x2, y2] = bounds(s);
      if (Math.hypot(x2 - x1, y2 - y1) < MIN_SIZE) return setShapes(shapes.slice(0, -1));
      commit(shapes);
      setStatus(`${LABEL[s.type]} eingefügt`);
    } else if (d.kind === 'move' && !d.moved) setShapes(d.base);
    else commit(shapes);
  };

  const endTyping = (keep: boolean) => {
    const p = typingAt.current;
    if (!p) return;
    typingAt.current = null;
    const text = textInput.current?.value.trim().slice(0, MAX_TEXT) ?? '';
    setTyping(null);
    if (keep && p && text) commit([...shapes, { type: 'text', color, width, pts: [p], text }]);
  };

  const key = (e: KeyboardEvent) => {
    if (typing) return; // the text field handles its own keys
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') {
      e.preventDefault();
      goto(e.shiftKey ? history.at + 1 : history.at - 1);
    } else if (mod && k === 'y') {
      e.preventDefault();
      goto(history.at + 1);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel !== null) {
      e.preventDefault();
      remove();
    } else if (e.key.startsWith('Arrow') && sel !== null) {
      // keyboard move of the selected shape: 1 step, with Shift 10
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[
        e.key
      ] ?? [0, 0];
      change((s) => ({ ...s, pts: s.pts.map(([x, y]) => [x + dx, y + dy]) }));
    } else if (!mod && !e.altKey && (e.target as Element).tagName !== 'INPUT') {
      const t = TOOLS.find(([, , shortcut]) => shortcut.toLowerCase() === k);
      if (t) pick(t[0]);
    }
  };

  const typingStyle =
    typing && h ? { left: `${(typing[0] / VIEW_W) * 100}%`, top: `${(typing[1] / h) * 100}%`, color } : undefined;

  return (
    <dialog
      ref={dialog}
      className="lp-markdlg"
      aria-label="Bild markieren"
      onKeyDown={key}
      onCancel={(e) => {
        // Escape: first drop the selection, then close; what was drawn is kept
        e.preventDefault();
        if (typing) return;
        if (sel !== null) setSel(null);
        else finish();
      }}
    >
      <div className="lp-markdlg__bar" role="toolbar" aria-label="Werkzeuge">
        <div className="lp-markdlg__tools">
          <div className="lp-markdlg__group">
            {TOOLS.map(([id, label, shortcut]) => (
              <button
                key={id}
                type="button"
                className="lp-marktool"
                aria-pressed={tool === id}
                aria-label={label}
                title={`${label} (${shortcut})`}
                onClick={() => pick(id)}
              >
                {/* biome-ignore lint/security/noDangerouslySetInnerHtml: fixed icons from this file */}
                <svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[id] }} />
              </button>
            ))}
          </div>
          <fieldset className="lp-markdlg__group">
            <legend className="lp-visually-hidden">Farbe</legend>
            {MARK_COLORS.map(([c, label]) => (
              <button
                key={c}
                type="button"
                className="lp-swatch"
                aria-pressed={color === c}
                aria-label={label}
                title={label}
                onClick={() => {
                  setColor(c);
                  change((s) => ({ ...s, color: c }));
                }}
              >
                <span style={{ background: c }} />
              </button>
            ))}
          </fieldset>
          <fieldset className="lp-markdlg__group">
            <legend className="lp-visually-hidden">Strichstärke</legend>
            {WIDTHS.map(([w, label]) => (
              <button
                key={w}
                type="button"
                className="lp-marktool"
                aria-pressed={width === w}
                aria-label={`Strich ${label}`}
                title={`Strich ${label}`}
                onClick={() => {
                  setWidth(w);
                  change((s) => ({ ...s, width: w }));
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 12h16" stroke="currentColor" strokeWidth={w / 1.6 + 0.6} strokeLinecap="round" />
                </svg>
              </button>
            ))}
          </fieldset>
          <div className="lp-markdlg__group">
            <button
              type="button"
              className="lp-marktool"
              disabled={history.at === 0}
              onClick={() => goto(history.at - 1)}
              title="Rückgängig (Strg+Z)"
            >
              Rückgängig
            </button>
            <button
              type="button"
              className="lp-marktool"
              disabled={history.at === history.list.length - 1}
              onClick={() => goto(history.at + 1)}
              title="Wiederholen (Strg+Y)"
            >
              Wiederholen
            </button>
            <button
              type="button"
              className="lp-marktool"
              disabled={!shapes.length}
              onClick={selectNext}
              title="Nächste Markierung auswählen, dann mit den Pfeiltasten verschieben"
            >
              Nächste Markierung
            </button>
            <button
              type="button"
              className="lp-marktool"
              disabled={sel === null}
              onClick={remove}
              title="Auswahl löschen (Entf)"
            >
              Löschen
            </button>
          </div>
        </div>
        <span className="lp-markdlg__spacer" />
        <button type="button" className="lp-btn" aria-pressed={peek} onClick={() => setPeek(!peek)}>
          Original
        </button>
        <button type="button" className="lp-btn lp-btn--primary" onClick={finish} autoFocus>
          Fertig
        </button>
      </div>
      <div className="lp-markdlg__stage">
        <div className="lp-markdlg__canvas">
          <img src={src} alt={alt} onLoad={(e) => loaded(e.currentTarget)} />
          {h > 0 && (
            <svg
              ref={svg}
              viewBox={`0 0 ${VIEW_W} ${h}`}
              aria-label="Zeichenfläche"
              role="application"
              visibility={peek ? 'hidden' : undefined}
              data-tool={tool}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              // markup from shared/annotations.ts and selectionSvg above: fixed colours, numbers, escaped text
              // biome-ignore lint/security/noDangerouslySetInnerHtml: see above
              dangerouslySetInnerHTML={{ __html: drawing(shapes, sel) }}
            />
          )}
          {typing && (
            <input
              ref={textInput}
              className="lp-markdlg__text"
              style={typingStyle}
              aria-label="Text für die Markierung"
              maxLength={MAX_TEXT}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') endTyping(true);
                if (e.key === 'Escape') endTyping(false);
              }}
              onBlur={() => endTyping(true)}
            />
          )}
        </div>
      </div>
      <p className="lp-markdlg__status" role="status">
        {status}
      </p>
    </dialog>
  );
}
