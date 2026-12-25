import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { type IsoDate, today } from '../shared/calendar.ts';
import { aboutBlock, blockExcerpt, CALLOUT_KINDS } from '../shared/document.ts';
import { HL_END, HL_START } from '../shared/highlight.ts';
import { getDay } from './db.ts';

export type SearchParams = {
  q: string;
  kind?: string;
  from?: IsoDate;
  to?: IsoDate;
  tag?: string;
  limit?: number;
  offset?: number;
};

/**
 * Full-text search over all blocks. Terms with 3+ characters use the trigram index (finds word parts and
 * code fragments, ignores case and umlaut accents); shorter terms fall back to a substring filter.
 */
export function search(db: DatabaseSync, p: SearchParams) {
  const terms = p.q.trim().split(/\s+/).filter(Boolean).slice(0, 8);
  const ftsTerms = terms.filter((t) => [...t].length >= 3);
  const shortTerms = terms.filter((t) => [...t].length < 3);
  const where: string[] = [];
  const args: SQLInputValue[] = [];
  if (ftsTerms.length) {
    where.push('blocks_fts MATCH ?');
    args.push(ftsTerms.map((t) => '"' + t.replace(/"/g, '""') + '"').join(' AND '));
  }
  for (const t of shortTerms) {
    where.push("(b.text LIKE ? ESCAPE '\\' OR b.tags LIKE ? ESCAPE '\\')");
    const like = '%' + t.replace(/[\\%_]/g, (m) => '\\' + m).replace(/^#/, '') + '%';
    args.push(like, like);
  }
  if (!terms.length && !p.tag && !p.kind) return { total: 0, results: [] };
  if (p.kind) {
    if (p.kind === 'marker') {
      where.push(`b.kind IN (${CALLOUT_KINDS.map(() => '?').join(', ')})`);
      args.push(...CALLOUT_KINDS);
    } else {
      where.push('b.kind = ?');
      args.push(p.kind);
    }
  }
  if (p.from) {
    where.push('b.date >= ?');
    args.push(p.from);
  }
  if (p.to) {
    where.push('b.date <= ?');
    args.push(p.to);
  }
  if (p.tag) {
    where.push("(' ' || b.tags || ' ') LIKE ?");
    args.push('% ' + p.tag.toLowerCase() + ' %');
  }
  const useFts = ftsTerms.length > 0;
  const from = useFts ? 'blocks_fts f JOIN blocks b ON b.date = f.date AND b.id = f.id' : 'blocks b';
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const limit = Math.min(Math.max(p.limit ?? 30, 1), 100);
  const offset = Math.max(p.offset ?? 0, 0);
  const total = (db.prepare(`SELECT count(*) AS n FROM ${from} ${whereSql}`).get(...args) as { n: number }).n;
  const snippet = useFts ? `snippet(blocks_fts, 0, '${HL_START}', '${HL_END}', '…', 28)` : 'substr(b.text, 1, 220)';
  const order = useFts ? 'ORDER BY bm25(blocks_fts, 10.0, 4.0, 6.0), b.date DESC' : 'ORDER BY b.date DESC, b.ord';
  const rows = db
    .prepare(
      `SELECT b.date, b.id, b.kind, b.status, b.heading, b.tags, b.image, ${snippet} AS snippet
       FROM ${from} ${whereSql} ${order} LIMIT ${limit} OFFSET ${offset}`,
    )
    .all(...args) as {
    date: string;
    id: string;
    kind: string;
    status: string | null;
    heading: string;
    tags: string;
    image: string | null;
    snippet: string;
  }[];
  return {
    total,
    results: rows.map((r) => ({ ...r, tags: r.tags ? r.tags.split(' ') : [] })),
  };
}

export function listTags(db: DatabaseSync) {
  return db
    .prepare(
      `SELECT tag, count(*) AS sections, count(DISTINCT date) AS days, max(date) AS lastDate
       FROM tag_sections GROUP BY tag ORDER BY lastDate DESC, tag`,
    )
    .all();
}

export function tagSections(db: DatabaseSync, tag: string, limit = 50, offset = 0) {
  const total = (
    db.prepare('SELECT count(*) AS n FROM tag_sections WHERE tag = ?').get(tag.toLowerCase()) as { n: number }
  ).n;
  const rows = db
    .prepare(
      'SELECT date, anchor, heading, excerpt, images FROM tag_sections WHERE tag = ? ORDER BY date DESC, ord LIMIT ? OFFSET ?',
    )
    .all(tag.toLowerCase(), Math.min(limit, 200), offset) as {
    date: string;
    anchor: string;
    heading: string;
    excerpt: string;
    images: string;
  }[];
  return { total, sections: rows.map((r) => ({ ...r, images: JSON.parse(r.images) as string[] })) };
}

const OPEN = " AND (status IS NULL OR status <> 'geklaert')";

/**
 * Markers of one kind. For questions, status 'offen' or 'geklaert', or 'faellig': open questions whose date
 * to bring them up in class has come, also when that day was missed, oldest date first.
 */
export function listMarkers(db: DatabaseSync, kind: string, status?: string, limit = 100, offset = 0) {
  const args: SQLInputValue[] = [kind];
  let extra = '';
  let order = 'date DESC, ord';
  if (kind === 'frage' && status === 'offen') extra = OPEN;
  else if (kind === 'frage' && status === 'faellig') {
    extra = `${OPEN} AND due IS NOT NULL AND due <= ?`;
    args.push(today());
    order = 'due, date, ord';
  } else if (status) {
    extra = ' AND status = ?';
    args.push(status);
  }
  const total = (db.prepare(`SELECT count(*) AS n FROM blocks WHERE kind = ?${extra}`).get(...args) as { n: number }).n;
  const items = db
    .prepare(
      `SELECT date, id, kind, status, due, heading, text, tags FROM blocks WHERE kind = ?${extra} ORDER BY ${order} LIMIT ? OFFSET ?`,
    )
    .all(...args, Math.min(limit, 200), offset) as { date: IsoDate; id: string }[];
  if (kind === 'frage') {
    // what a question was asked about ("Frage dazu"), also after the block was moved
    const docs = new Map<string, ReturnType<typeof getDay>>();
    for (const it of items as { date: IsoDate; id: string; about?: string }[]) {
      if (!docs.has(it.date)) docs.set(it.date, getDay(db, it.date));
      const about = aboutBlock(docs.get(it.date)?.doc ?? [], it.id);
      if (about) it.about = blockExcerpt(about.block);
    }
  }
  return { total, items };
}

const DAY_OFF = ['feiertag', 'urlaub', 'krank', 'frei'];

/** Days from `from` on that are marked as no lesson day (holiday, vacation, sick, free). */
export function daysOff(db: DatabaseSync, from: IsoDate): IsoDate[] {
  return (
    db
      .prepare(
        `SELECT date FROM days WHERE date >= ? AND json_extract(meta, '$.status') IN (${DAY_OFF.map(() => '?').join(', ')}) ORDER BY date`,
      )
      .all(from, ...DAY_OFF) as { date: IsoDate }[]
  ).map((r) => r.date);
}

export function daySummaries(db: DatabaseSync, from: IsoDate, to: IsoDate) {
  const rows = db
    .prepare(
      `SELECT d.date, d.revision, d.meta, d.updated_at AS updatedAt, s.titles, s.tags, s.blocks, s.images, s.questions_open AS questionsOpen, s.markers
       FROM days d LEFT JOIN day_summary s ON s.date = d.date WHERE d.date BETWEEN ? AND ? ORDER BY d.date`,
    )
    .all(from, to) as Record<string, unknown>[];
  return rows.map((r) => ({
    ...r,
    date: r.date as string,
    meta: JSON.parse(String(r.meta ?? '{}')),
    titles: JSON.parse(String(r.titles ?? '[]')),
    tags: JSON.parse(String(r.tags ?? '[]')),
  }));
}

/** All days with content, newest first, for the archive list (grouped into weeks by the client). */
// shortcut: returns every day in one response (~200 bytes each, a few hundred days); page it if it passes ~2000 days
export function archive(db: DatabaseSync) {
  const rows = db
    .prepare(
      `SELECT d.date, s.titles, s.tags, s.blocks FROM days d JOIN day_summary s ON s.date = d.date WHERE s.blocks > 0 ORDER BY d.date DESC`,
    )
    .all() as { date: string; titles: string; tags: string; blocks: number }[];
  return rows.map((r) => ({ date: r.date, titles: JSON.parse(r.titles), tags: JSON.parse(r.tags), blocks: r.blocks }));
}

export function recentDays(db: DatabaseSync, limit = 6) {
  return db.prepare('SELECT date, updated_at AS updatedAt FROM days ORDER BY updated_at DESC LIMIT ?').all(limit);
}

export function recentTags(db: DatabaseSync, limit = 12) {
  return db
    .prepare(
      'SELECT tag, max(date) AS lastDate, count(*) AS sections FROM tag_sections GROUP BY tag ORDER BY lastDate DESC, sections DESC LIMIT ?',
    )
    .all(limit);
}
