import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { getPreferences, parsePreferences, setPreferences } from '../preferences.ts';

export function registerPreferenceRoutes(app: FastifyInstance, db: DatabaseSync): void {
  app.get('/api/preferences', async () => getPreferences(db));

  app.put<{ Body: unknown }>('/api/preferences', async (req) => {
    const prefs = parsePreferences(req.body);
    setPreferences(db, prefs);
    return prefs;
  });
}
