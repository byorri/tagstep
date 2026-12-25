// Markings drawn over an image block. The picture file is never touched: the block keeps a list of shapes
// in its 'annotations' prop, as JSON, with coordinates relative to the picture (0 to 1), so they fit at
// every size: in the editor, enlarged, printed. Shared by the server (validation, search) and the web app.

export const SHAPE_TYPES = ['rect', 'ellipse', 'arrow', 'line', 'pen', 'marker', 'text'] as const;
export type ShapeType = (typeof SHAPE_TYPES)[number];

export const MARK_COLORS = [
  ['#d6362a', 'Rot'],
  ['#1f6fd1', 'Blau'],
  ['#0a8a5a', 'Grün'],
  ['#f2c200', 'Gelb'],
  ['#18212b', 'Schwarz'],
] as const;
/** stroke widths in thousandths of the picture width */
export const MARK_WIDTHS = [
  [0.002, 'dünn'],
  [0.004, 'mittel'],
  [0.008, 'dick'],
] as const;

export type Point = [number, number];
/** One shape; pts and width relative to the picture (x to its width, y to its height). */
export type Shape = { type: ShapeType; color: string; width: number; pts: Point[]; text?: string };
export type Annotations = { aspect: number; shapes: Shape[] };

export const MAX_SHAPES = 200;
export const MAX_PEN_POINTS = 2000;
export const MAX_TEXT = 120;
const COLORS = new Set<string>(MARK_COLORS.map(([c]) => c));

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
// a little outside the picture is fine (an arrow from the edge), far outside is a broken value
const coord = (v: unknown) => finite(v) && v >= -0.5 && v <= 1.5;
const clampCoord = (v: number) => Math.min(1.5, Math.max(-0.5, v));
const round = (v: number) => Math.round(v * 10000) / 10000;

function cleanShape(v: unknown): Shape | null {
  if (!v || typeof v !== 'object') return null;
  const s = v as Record<string, unknown>;
  if (!SHAPE_TYPES.includes(s.type as ShapeType) || typeof s.color !== 'string' || !COLORS.has(s.color)) return null;
  if (!finite(s.width) || s.width <= 0 || s.width > 0.05 || !Array.isArray(s.pts)) return null;
  const type = s.type as ShapeType;
  const count = type === 'text' ? 1 : type === 'pen' ? null : 2;
  if (count !== null ? s.pts.length !== count : s.pts.length < 2 || s.pts.length > MAX_PEN_POINTS) return null;
  const pts: Point[] = [];
  for (const p of s.pts) {
    if (!Array.isArray(p) || p.length !== 2 || !coord(p[0]) || !coord(p[1])) return null;
    pts.push([round(p[0]), round(p[1])]);
  }
  const shape: Shape = { type, color: s.color, width: round(s.width), pts };
  if (type === 'text') {
    const text = typeof s.text === 'string' ? s.text.trim().slice(0, MAX_TEXT) : '';
    if (!text) return null;
    shape.text = text;
  }
  return shape;
}

/** The markings of a block prop. A broken value reads as none; a single broken shape is left out. */
export function parseAnnotations(value: unknown): Annotations | null {
  if (typeof value !== 'string' || !value) return null;
  let data: unknown;
  try {
    data = JSON.parse(value);
  } catch {
    return null; // a hand-edited or cut-off value: the picture shows without markings
  }
  if (!data || typeof data !== 'object') return null;
  const { aspect, shapes } = data as Record<string, unknown>;
  if (!finite(aspect) || aspect <= 0 || aspect > 100 || !Array.isArray(shapes)) return null;
  // the editor never produces more or broken shapes (fromView, MarkEditor); this only guards stored values
  const clean = shapes.slice(0, MAX_SHAPES).flatMap((s) => cleanShape(s) ?? []);
  return clean.length ? { aspect: round(aspect), shapes: clean } : null;
}

/** The value to store: '' for no markings, otherwise the cleaned JSON. */
export function serializeAnnotations(a: Annotations | null): string {
  return a?.shapes.length ? JSON.stringify(a) : '';
}

/** What the server keeps of a prop sent by a client. */
export const cleanAnnotationsProp = (value: unknown): string => serializeAnnotations(parseAnnotations(value));

/** The text labels, for search and export. */
export const annotationTexts = (value: unknown): string[] =>
  (parseAnnotations(value)?.shapes ?? []).flatMap((s) => (s.text ? [s.text] : []));

// ---- drawing (SVG markup; colours come from the fixed list and numbers are checked, text is escaped)

/** drawing units: the picture is 1000 wide, its height follows the aspect ratio */
export const VIEW_W = 1000;

const esc = (t: string) =>
  t.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c] as string);
const n = (v: number) => String(Math.round(v * 10) / 10);
const pt = ([x, y]: Point) => `${n(x)},${n(y)}`;

/** a shape in drawing units */
export type ViewShape = Shape;
export const toView = (s: Shape, h: number): ViewShape => ({
  ...s,
  width: s.width * VIEW_W,
  pts: s.pts.map(([x, y]) => [x * VIEW_W, y * h]),
});
/** Back to relative values, always within what parseAnnotations keeps: coordinates bounded, a long pen line thinned. */
export function fromView(s: ViewShape, h: number): Shape {
  // every step-th point plus the last one: (n - 1) / step + 1 <= MAX_PEN_POINTS
  const step = s.pts.length > MAX_PEN_POINTS ? Math.ceil((s.pts.length - 1) / (MAX_PEN_POINTS - 1)) : 1;
  const pts = step > 1 ? s.pts.filter((_, i) => i % step === 0 || i === s.pts.length - 1) : s.pts;
  return {
    ...s,
    width: round(s.width / VIEW_W),
    pts: pts.map(([x, y]) => [round(clampCoord(x / VIEW_W)), round(clampCoord(y / h))]),
  };
}

export function bounds(s: ViewShape): [number, number, number, number] {
  const xs = s.pts.map((p) => p[0]);
  const ys = s.pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export const textSize = (s: ViewShape) => 10 + s.width * 5;

function arrowHead([x1, y1]: Point, [x2, y2]: Point, w: number) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const l = 6 * w + 10;
  const p = (d: number): Point => [x2 - l * Math.cos(a + d), y2 - l * Math.sin(a + d)];
  return `M${pt(p(0.45))}L${pt([x2, y2])}L${pt(p(-0.45))}`;
}

function smooth(pts: Point[]) {
  let d = `M${pt(pts[0])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const m: Point = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2];
    d += `Q${pt(pts[i])} ${pt(m)}`;
  }
  return `${d}L${pt(pts[pts.length - 1])}`;
}

/** One shape in drawing units as SVG; extra attributes go on the element that can be clicked. */
export function shapeSvg(s: ViewShape, attrs = ''): string {
  const stroke = `stroke="${s.color}" stroke-width="${n(s.width)}" fill="none" stroke-linecap="round" stroke-linejoin="round"`;
  const [x1, y1, x2, y2] = bounds(s);
  switch (s.type) {
    case 'rect':
      return `<rect x="${n(x1)}" y="${n(y1)}" width="${n(x2 - x1)}" height="${n(y2 - y1)}" rx="2" ${stroke}${attrs}/>`;
    case 'ellipse':
      return `<ellipse cx="${n((x1 + x2) / 2)}" cy="${n((y1 + y2) / 2)}" rx="${n((x2 - x1) / 2)}" ry="${n((y2 - y1) / 2)}" ${stroke}${attrs}/>`;
    case 'marker':
      return `<rect x="${n(x1)}" y="${n(y1)}" width="${n(x2 - x1)}" height="${n(y2 - y1)}" fill="${s.color}" opacity=".35" style="mix-blend-mode:multiply"${attrs}/>`;
    case 'line':
      return `<path d="M${pt(s.pts[0])}L${pt(s.pts[1])}" ${stroke}${attrs}/>`;
    case 'arrow':
      return `<path d="M${pt(s.pts[0])}L${pt(s.pts[1])}${arrowHead(s.pts[0], s.pts[1], s.width)}" ${stroke}${attrs}/>`;
    case 'pen':
      return `<path d="${smooth(s.pts)}" ${stroke}${attrs}/>`;
    case 'text':
      return `<text x="${n(x1)}" y="${n(y1)}" fill="${s.color}" font-size="${n(textSize(s))}" font-weight="600" font-family="Atkinson Hyperlegible Next, system-ui, sans-serif" paint-order="stroke" stroke="#fff" stroke-width="4" stroke-linejoin="round" dominant-baseline="hanging"${attrs}>${esc(s.text ?? '')}</text>`;
  }
}

/** The height of the drawing for a picture of this aspect ratio (height / width). */
export const viewHeight = (aspect: number) => Math.round(VIEW_W * aspect);

/** All markings as the inner markup of an SVG with viewBox 0 0 VIEW_W viewHeight(aspect). */
export const annotationsSvg = (a: Annotations) =>
  a.shapes.map((s) => shapeSvg(toView(s, viewHeight(a.aspect)))).join('');

/**
 * A standalone SVG for outside the app: the picture (embedded as a data URL, so viewers that block external
 * files show it too) with the markings over it, in the same geometry as the overlay in the app.
 */
export function markedPictureSvg(a: Annotations, dataUrl: string): string {
  const h = viewHeight(a.aspect);
  const href = esc(dataUrl);
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${VIEW_W}" height="${h}" viewBox="0 0 ${VIEW_W} ${h}"><image width="${VIEW_W}" height="${h}" preserveAspectRatio="none" href="${href}" xlink:href="${href}"/>${annotationsSvg(a)}</svg>\n`;
}
