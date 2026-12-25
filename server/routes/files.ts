import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../errors.ts';
import { filesDir, MIME, parseFileName, storeFile } from '../files.ts';

type NameParams = { name: string };

export function registerFileRoutes(app: FastifyInstance, db: DatabaseSync, home: string): void {
  app.put<{ Params: NameParams }>('/files/:name', async (req, reply) => {
    if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'Bitte Bilddaten senden');
    const { created } = storeFile(db, home, req.params.name, req.body);
    return reply.code(created ? 201 : 200).send({ url: `/files/${req.params.name}` });
  });

  app.get<{ Params: NameParams }>('/files/:name', async (req, reply) => {
    const parsed = parseFileName(req.params.name);
    if (!parsed) throw new HttpError(404, 'Nicht gefunden');
    const path = join(filesDir(home), req.params.name);
    if (!existsSync(path)) throw new HttpError(404, 'Nicht gefunden');
    reply.header('Content-Type', MIME[parsed.ext]);
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    // an uploaded file is never allowed to run as a page, even if a browser sniffs it as HTML
    reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
    return reply.send(readFileSync(path));
  });
}
