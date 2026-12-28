// Review cards: answered questions (the answer is what was written inside the question) and,
// if chosen, key sentences. Ratings are kept apart from the notes, which a review never changes.
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { type Block, blockText } from '../shared/document.ts';
import { getSetting, setSetting } from './db.ts';
import type { DateRange } from './validation.ts';

export const RATINGS = ['gewusst', 'unsicher', 'nicht'] as const;
export type Rating = (typeof RATINGS)[number];
export const REVIEW_KINDS = { frage: ['frage'], merksatz: ['merksatz'], beides: ['frage', 'merksatz'] } as const;

// shortcut: all ratings in one settings value (a few hundred cards); a table once there are thousands
const RATINGS_KEY = 'review_ratings';
type Stored = Record<string, { rating: Rating; at: string }>;

const stored = (db: DatabaseSync): Stored => JSON.parse(getSetting(db, RATINGS_KEY) ?? '{}');

function findBlock(doc: Block[], id: string): Block | undefined {
  for (const b of doc) {
    if (b.id === id) return b;
    const inner = b.children && findBlock(b.children, id);
    if (inner) return inner;
  }
}

const hasContent = (b: Block): boolean =>
  b.type === 'image' || !!blockText(b).trim() || (b.children ?? []).some(hasContent);

export function reviewCards(
  db: DatabaseSync,
  kinds: readonly string[],
  opts: { tag?: string; range?: DateRange } = {},
) {
  const args: SQLInputValue[] = [...kinds];
  let where = `kind IN (${kinds.map(() => '?').join(', ')})`;
  if (opts.range) {
    where += ' AND date BETWEEN ? AND ?';
    args.push(opts.range.from, opts.range.to);
  }
  if (opts.tag) {
    // tags are stored space-separated; '_' (allowed in tag names), '%' and '\' are escaped for LIKE
    where += " AND (' ' || tags || ' ') LIKE ? ESCAPE '\\'";
    args.push(`% ${opts.tag.replace(/[\\%_]/g, '\\$&')} %`);
  }
  const rows = db
    .prepare(`SELECT date, id, kind, heading FROM blocks WHERE ${where} ORDER BY date, ord`)
    .all(...args) as { date: string; id: string; kind: string; heading: string }[];
  const docs = new Map<string, Block[]>();
  const ratings = stored(db);
  const cards = [];
  for (const r of rows) {
    if (!docs.has(r.date)) {
      const row = db.prepare('SELECT doc FROM days WHERE date = ?').get(r.date) as { doc: string } | undefined;
      docs.set(r.date, row ? JSON.parse(row.doc) : []);
    }
    const block = findBlock(docs.get(r.date) ?? [], r.id);
    if (!block) continue;
    // a question without a written answer is no card: nothing is made up for the back side
    const answer = r.kind === 'frage' ? (block.children ?? []).filter(hasContent) : [block];
    if (!answer.length) continue;
    cards.push({
      id: r.id,
      date: r.date,
      kind: r.kind,
      heading: r.heading,
      prompt: r.kind === 'frage' ? (block.content ?? []) : [],
      answer,
      rating: ratings[r.id]?.rating ?? null,
    });
  }
  return cards;
}

/** Stores a rating for a marked block; false when no such block exists. */
export function rateCard(db: DatabaseSync, id: string, rating: Rating): boolean {
  if (!db.prepare("SELECT 1 FROM blocks WHERE id = ? AND kind IN ('frage', 'merksatz')").get(id)) return false;
  // ratings of blocks that no longer exist are dropped on the way, so the setting does not grow forever. A card that
  // was converted into text keeps its rating: it counts again once the block is a card again (ADR 0021)
  const live = new Set((db.prepare('SELECT id FROM blocks').all() as { id: string }[]).map((r) => r.id));
  const all = Object.fromEntries(Object.entries(stored(db)).filter(([k]) => live.has(k)));
  all[id] = { rating, at: new Date().toISOString() };
  setSetting(db, RATINGS_KEY, JSON.stringify(all));
  return true;
}
