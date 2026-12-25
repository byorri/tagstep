import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { isIsoDate } from '../../shared/calendar.ts';
import { DOC_FORMAT } from '../../shared/document.ts';
import {
  addRevision,
  getDay,
  getRevisionById,
  listDays,
  listRevisions,
  type QuestionChange,
  saveDay,
  updateQuestion,
} from '../db.ts';
import { HttpError } from '../errors.ts';
import { parseDate, parseRange, validateDoc, validateMeta } from '../validation.ts';

type DateParams = { date: string };
type SaveBody = { baseRevision?: number; doc?: unknown; meta?: unknown; format?: unknown };
const CONFLICT = 'Auf einem anderen Gerät geändert';

export function registerDayRoutes(app: FastifyInstance, db: DatabaseSync): void {
  const outdated = (reply: FastifyReply, date: string) =>
    reply.code(426).send({
      // 0.3 appends ". Dein Text ist auf diesem Gerät gesichert und wird erneut gesendet."; after the reload it becomes a copy
      error: 'Diese Seite ist veraltet und kann nicht speichern. Bitte neu laden',
      current: getDay(db, date) ?? { date, revision: 0, doc: [], meta: {}, updatedAt: null },
    });

  // several days at once for the print view; empty days are left out
  app.get<{ Querystring: Record<string, unknown> }>('/api/days', async (req) => {
    const range = parseRange(req.query);
    if (!range) throw new HttpError(400, 'Zeitraum fehlt');
    return listDays(db, range.from, range.to);
  });

  app.get<{ Params: DateParams }>('/api/days/:date', async (req) => {
    const date = parseDate(req.params.date);
    return getDay(db, date) ?? { date, revision: 0, doc: [], meta: {}, updatedAt: null };
  });

  // 409 carries the stored day, so the client can keep its own text as a conflict copy and show the newer one
  app.put<{ Params: DateParams; Body: SaveBody }>('/api/days/:date', async (req, reply) => {
    const date = parseDate(req.params.date);
    const body = req.body ?? {};
    if (typeof body.baseRevision !== 'number') throw new HttpError(400, 'baseRevision fehlt');
    // an app from before or after this version would lose content it does not know; a conflict copy stays allowed
    if (body.format !== DOC_FORMAT) return outdated(reply, date);
    const result = saveDay(db, date, body.baseRevision, validateDoc(body.doc), validateMeta(body.meta));
    if (!result.ok) return reply.code(409).send({ error: CONFLICT, current: result.current });
    return { revision: result.revision };
  });

  app.post<{ Params: DateParams; Body: SaveBody }>('/api/days/:date/conflict-copy', async (req) => {
    const date = parseDate(req.params.date);
    const body = req.body ?? {};
    const copy = {
      revision: Number(body.baseRevision ?? 0),
      doc: validateDoc(body.doc),
      meta: validateMeta(body.meta),
    };
    return { id: addRevision(db, date, copy, 'konflikt') };
  });

  app.get<{ Params: DateParams }>('/api/days/:date/revisions', async (req) =>
    listRevisions(db, parseDate(req.params.date)),
  );

  app.get<{ Params: { id: string } }>('/api/revisions/:id', async (req) => {
    const revision = getRevisionById(db, Number(req.params.id));
    if (!revision) throw new HttpError(404, 'Version nicht gefunden');
    return revision;
  });

  app.post<{ Params: DateParams; Body: { revisionId?: number; baseRevision?: number; format?: unknown } }>(
    '/api/days/:date/restore',
    async (req, reply) => {
      const date = parseDate(req.params.date);
      const { revisionId, baseRevision, format } = req.body ?? {};
      // an older app would put back a version over content it cannot show; the 0.4 app may, the version before stays
      if (format !== DOC_FORMAT) return outdated(reply, date);
      const revision = getRevisionById(db, Number(revisionId));
      if (!revision || revision.date !== date) throw new HttpError(404, 'Version nicht gefunden');
      const current = getDay(db, date);
      if (current) addRevision(db, date, current, 'vor-wiederherstellung');
      const result = saveDay(db, date, Number(baseRevision), revision.doc, revision.meta);
      if (!result.ok) return reply.code(409).send({ error: CONFLICT, current: result.current });
      return { revision: result.revision };
    },
  );

  /** Answer or postpone a question from the list view, without opening the editor. */
  app.patch<{ Params: DateParams & { id: string }; Body: { status?: unknown; wiedervorlage?: unknown } }>(
    '/api/days/:date/blocks/:id',
    async (req, reply) => {
      const date = parseDate(req.params.date);
      const { status, wiedervorlage } = req.body ?? {};
      const change: QuestionChange = {};
      if (status !== undefined) {
        if (status !== 'offen' && status !== 'geklaert')
          throw new HttpError(400, 'status muss offen oder geklaert sein');
        change.status = status;
      }
      if (wiedervorlage !== undefined) {
        if (wiedervorlage !== '' && !isIsoDate(wiedervorlage)) throw new HttpError(400, 'Wiedervorlage ist kein Datum');
        change.wiedervorlage = wiedervorlage;
      }
      if (!Object.keys(change).length) throw new HttpError(400, 'Nichts zu ändern');
      const revision = updateQuestion(db, date, req.params.id, change);
      if (revision == null) return reply.code(404).send({ error: 'Frage nicht gefunden' });
      return { revision };
    },
  );
}
