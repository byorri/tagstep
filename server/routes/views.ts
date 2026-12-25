// Read-only views across all days: week, search, topics, markers, archive.

import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { addDays, holidayName, isIsoDate, isoWeek, mondayOf, today } from '../../shared/calendar.ts';
import {
  archive,
  daySummaries,
  daysOff,
  listMarkers,
  listTags,
  recentDays,
  recentTags,
  search,
  tagSections,
} from '../queries.ts';
import { parseDate, queryInt, text } from '../validation.ts';

/** query values are unchecked input: repeated keys arrive as arrays */
type Query = Record<string, unknown>;

export function registerViewRoutes(app: FastifyInstance, db: DatabaseSync): void {
  app.get('/api/today', async () => {
    const date = today();
    return { date, ...isoWeek(date) };
  });

  // the client skips these when it proposes the next lesson day for a question
  app.get('/api/days-off', async () => ({ dates: daysOff(db, today()) }));

  app.get<{ Params: { date: string } }>('/api/week/:date', async (req) => {
    const monday = mondayOf(parseDate(req.params.date));
    const summaries = new Map(daySummaries(db, monday, addDays(monday, 6)).map((s) => [s.date, s]));
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(monday, i);
      return { date, holiday: holidayName(date) ?? null, summary: summaries.get(date) ?? null };
    });
    return { monday, ...isoWeek(monday), days };
  });

  app.get<{ Querystring: Query }>('/api/search', async (req) => {
    const q = req.query;
    const from = text(q.from);
    const to = text(q.to);
    return search(db, {
      q: (text(q.q) ?? '').slice(0, 200),
      kind: text(q.kind) || undefined,
      from: isIsoDate(from) ? from : undefined,
      to: isIsoDate(to) ? to : undefined,
      tag: text(q.tag) || undefined,
      limit: queryInt(q.limit, 30, 1, 100),
      offset: queryInt(q.offset, 0, 0, Number.MAX_SAFE_INTEGER),
    });
  });

  app.get('/api/tags', async () => listTags(db));

  app.get<{ Params: { tag: string }; Querystring: Query }>('/api/tags/:tag', async (req) =>
    tagSections(db, req.params.tag, 50, queryInt(req.query.offset, 0, 0, Number.MAX_SAFE_INTEGER)),
  );

  app.get<{ Querystring: Query }>('/api/markers', async (req) => {
    const { kind, status, offset } = req.query;
    return listMarkers(db, text(kind) ?? 'frage', text(status), 100, queryInt(offset, 0, 0, Number.MAX_SAFE_INTEGER));
  });

  app.get('/api/archive', async () => archive(db));

  app.get('/api/overview', async () => {
    const date = today();
    return {
      today: date,
      ...isoWeek(date),
      openQuestions: listMarkers(db, 'frage', 'offen', 5),
      recentTags: recentTags(db),
      recentDays: recentDays(db),
    };
  });
}
