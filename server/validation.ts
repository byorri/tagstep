// Checks for everything a client sends. The editor format itself belongs to BlockNote, so documents get a
// structural check plus link sanitizing, not a full schema.
import { cleanAnnotationsProp } from '../shared/annotations.ts';
import { type IsoDate, isIsoDate } from '../shared/calendar.ts';
import { type Block, type Inline, isPreviewHeight, MAX_COLUMNS, PREVIEW_HEIGHT } from '../shared/document.ts';
import type { DayMeta } from './db.ts';
import { HttpError } from './errors.ts';

const SAFE_HREF = /^(https?:|mailto:|\/(?!\/)|#)/i;
const MAX_NESTING = 30;
const MAX_META_TEXT = 500;
const MAX_PAUSE_MINUTES = 600;
const BLOCK_ID = /^[\w-]{1,64}$/;
const DAY_STATUSES: readonly NonNullable<DayMeta['status']>[] = ['unterricht', 'feiertag', 'urlaub', 'krank', 'frei'];

/** Validates a day document in place; unsafe links (javascript:, data:, //host) are neutralized, not rejected. */
export function validateDoc(doc: unknown): Block[] {
  if (!Array.isArray(doc)) throw new HttpError(400, 'doc muss eine Liste sein');
  const fixInline = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      // the search index reads every inline item, so a null here would fail every later save of the day
      if (!item || typeof item !== 'object') throw new HttpError(400, 'Ungültiger Inhalt');
      const inline = item as Inline;
      if (inline.type === 'link' && typeof inline.href === 'string' && !SAFE_HREF.test(inline.href.trim()))
        inline.href = '#';
      if (Array.isArray(inline.content)) fixInline(inline.content);
    }
  };
  // tables keep their text in rows of cells, which may hold links like any paragraph
  const fixTable = (content: { rows?: unknown }) => {
    if (!Array.isArray(content.rows)) throw new HttpError(400, 'Ungültige Tabelle');
    for (const row of content.rows) {
      const cells = (row as { cells?: unknown } | null)?.cells;
      if (!Array.isArray(cells)) throw new HttpError(400, 'Ungültige Tabelle');
      for (const cell of cells) {
        if (Array.isArray(cell)) fixInline(cell);
        else if (cell && typeof cell === 'object') fixInline((cell as { content?: unknown }).content);
        else throw new HttpError(400, 'Ungültige Tabelle');
      }
    }
  };
  const walk = (blocks: unknown[], depth: number, parent = '') => {
    if (depth > MAX_NESTING) throw new HttpError(400, 'Zu tief verschachtelt');
    for (const block of blocks as Block[]) {
      if (!block || typeof block.id !== 'string' || typeof block.type !== 'string')
        throw new HttpError(400, 'Ungültiger Block');
      // the shape the editor's schema allows (anything else would not open): a list of 2 to 4 columns, not
      // directly in a column, and no text of its own. Deeper, below an indented block, BlockNote allows columns.
      const layout = block.type === 'column' || block.type === 'columnList';
      const columns = Array.isArray(block.children) ? block.children : [];
      const width = block.props?.width;
      if (
        (block.type === 'column') !== (parent === 'columnList') ||
        (layout && block.content !== undefined && !(Array.isArray(block.content) && block.content.length === 0)) ||
        (block.type === 'column' && (typeof width !== 'number' || !(width > 0 && width <= 100))) ||
        (block.type === 'columnList' &&
          (parent === 'column' ||
            columns.length < 2 ||
            columns.length > MAX_COLUMNS ||
            columns.some((c) => c?.type !== 'column')))
      )
        throw new HttpError(400, 'Ungültige Spalten');
      // the live preview shows the code of its section and has no text; only the frame height is stored
      if (block.type === 'codePreview') {
        if (block.content !== undefined && !(Array.isArray(block.content) && block.content.length === 0))
          throw new HttpError(400, 'Ungültige Vorschau');
        block.props = {
          height: isPreviewHeight(block.props?.height) ? Math.round(block.props.height) : PREVIEW_HEIGHT,
        };
      }
      if (Array.isArray(block.content)) fixInline(block.content);
      else if (block.content?.type === 'tableContent') fixTable(block.content);
      const url = block.props?.url;
      if (typeof url === 'string' && url !== '' && !SAFE_HREF.test(url) && block.props) block.props.url = '';
      // a question's date is shown in a date field and indexed; anything but a real date becomes "no date"
      const due = block.props?.wiedervorlage;
      if (due !== undefined && due !== '' && !isIsoDate(due) && block.props) block.props.wiedervorlage = '';
      // "Frage dazu": the id of the block asked about; only looked up, never shown
      const about = block.props?.about;
      if (about !== undefined && about !== '' && block.props && !(typeof about === 'string' && BLOCK_ID.test(about)))
        block.props.about = '';
      // markings are drawn as SVG in the app: only known shapes, colours and numbers are kept
      if (block.props && block.props.annotations !== undefined && block.props.annotations !== '')
        block.props.annotations = cleanAnnotationsProp(block.props.annotations);
      if (Array.isArray(block.children)) walk(block.children, depth + 1, block.type);
    }
  };
  walk(doc, 0);
  return doc as Block[];
}

/** Keeps only known fields with valid values; anything else is dropped silently. */
export function validateMeta(meta: unknown): DayMeta {
  if (meta == null) return {};
  if (typeof meta !== 'object' || Array.isArray(meta)) throw new HttpError(400, 'meta ungültig');
  const input = meta as Record<string, unknown>;
  const out: DayMeta = {};
  if (typeof input.status === 'string' && (DAY_STATUSES as readonly string[]).includes(input.status)) {
    out.status = input.status as DayMeta['status'];
  }
  for (const key of ['modul', 'note'] as const) {
    if (typeof input[key] === 'string') out[key] = input[key].slice(0, MAX_META_TEXT);
  }
  for (const key of ['start', 'end'] as const) {
    if (typeof input[key] === 'string' && /^\d{2}:\d{2}$/.test(input[key])) out[key] = input[key];
  }
  if (typeof input.pauseMin === 'number' && input.pauseMin >= 0 && input.pauseMin < MAX_PAUSE_MINUTES) {
    out.pauseMin = Math.round(input.pauseMin);
  }
  return out;
}

export function parseDate(value: string | undefined): IsoDate {
  if (!isIsoDate(value)) throw new HttpError(400, 'Ungültiges Datum');
  return value;
}

export type DateRange = { from: IsoDate; to: IsoDate };
/** a year is the longest range for printing and partial exports; the full export has no limit */
const MAX_RANGE_DAYS = 366;

/** '?von=…&bis=…' as a date range; both missing means no range. One missing, reversed or too long → 400. */
export function parseRange(query: Record<string, unknown>): DateRange | undefined {
  const von = optionalText(query.von, 'von');
  const bis = optionalText(query.bis, 'bis');
  if (von === undefined && bis === undefined) return undefined;
  const from = parseDate(von);
  const to = parseDate(bis);
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (days < 0 || days >= MAX_RANGE_DAYS) throw new HttpError(400, 'Zeitraum ungültig (höchstens ein Jahr)');
  return { from, to };
}

/**
 * A single text value from a query or JSON body, else undefined. Repeated query keys arrive as arrays
 * and JSON may hold numbers or lists where text is expected.
 */
export function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Like text(), but a value that is there and not a single text (a repeated query key) is an error instead
 * of counting as missing; for parameters where "missing" means "everything", such as an export range.
 */
export function optionalText(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new HttpError(400, `Parameter „${name}“ ist mehrfach oder ungültig angegeben`);
  return value;
}

/** Whole number from a query string, clamped to [min, max]; missing or invalid input gives the fallback. */
export function queryInt(value: unknown, fallback: number, min: number, max: number): number {
  const raw = text(value);
  const n = Number(raw);
  if (raw === undefined || raw === '' || !Number.isInteger(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}
