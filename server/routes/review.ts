import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../errors.ts';
import { RATINGS, type Rating, REVIEW_KINDS, rateCard, reviewCards } from '../review.ts';
import { optionalText, parseRange } from '../validation.ts';

type Query = Record<string, unknown>;

export function registerReviewRoutes(app: FastifyInstance, db: DatabaseSync): void {
  app.get<{ Querystring: Query }>('/api/review', async (req) => {
    const art = optionalText(req.query.art, 'art') ?? 'frage';
    if (!Object.hasOwn(REVIEW_KINDS, art)) throw new HttpError(400, 'Art unbekannt');
    const tag = optionalText(req.query.thema, 'thema')?.toLowerCase() || undefined;
    return reviewCards(db, REVIEW_KINDS[art as keyof typeof REVIEW_KINDS], { tag, range: parseRange(req.query) });
  });

  app.post<{ Params: { id: string }; Body: { rating?: unknown } }>('/api/review/:id', async (req) => {
    const rating = req.body?.rating;
    if (!(RATINGS as readonly unknown[]).includes(rating)) throw new HttpError(400, 'Bewertung unbekannt');
    if (!rateCard(db, req.params.id, rating as Rating)) throw new HttpError(404, 'Karte nicht gefunden');
    return { ok: true };
  });
}
