import { randomBytes } from 'node:crypto';
import { createWriteStream, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { APP_NAME } from '../../shared/product.ts';
import { HttpError } from '../errors.ts';
import { isLocalDirect } from '../security.ts';
import { type Updates, updatesDir } from '../updates.ts';

/** a setup chosen by hand may be this large (today about 30 MB) */
const MAX_SETUP_BYTES = 512 * 1024 * 1024;
const SETUP_TYPE = 'application/vnd.microsoft.portable-executable';

/** Version and updates (ADR 0011). Downloading and installing only at the server PC itself. */
export function registerUpdateRoutes(app: FastifyInstance, updates: Updates): void {
  const atServer = (req: FastifyRequest) => {
    // and from this very server: a page of another local program (another port) is no window of this app
    const own = `http://${req.headers.host ?? ''}`.toLowerCase();
    if (!isLocalDirect(req) || req.headers.origin?.toLowerCase() !== own)
      throw new HttpError(403, `Updates laden und installieren geht nur direkt am PC, auf dem ${APP_NAME} läuft.`);
  };
  const run = async <T>(f: () => T | Promise<T>) => {
    try {
      return await f();
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(422, (e as Error).message);
    }
  };

  app.get('/api/updates', async (req) => ({ ...updates.status(), atServer: isLocalDirect(req) }));
  app.post('/api/updates/check', async () => run(() => updates.check()));
  app.post<{ Body: { on?: unknown } }>('/api/updates/auto', async (req) => {
    if (typeof req.body?.on !== 'boolean') throw new HttpError(400, 'on fehlt');
    return updates.setAuto(req.body.on);
  });
  app.post('/api/updates/connect', async () => run(() => updates.connect()));
  app.post('/api/updates/connect/cancel', async () => updates.cancelConnect());
  app.post('/api/updates/disconnect', async () => updates.disconnect());
  app.post('/api/updates/dismiss', async () => updates.dismissResult());

  app.post('/api/updates/download', async (req) => {
    atServer(req);
    return run(() => updates.startDownload());
  });
  app.post<{ Body: { target?: unknown } }>('/api/updates/install', async (req) => {
    atServer(req);
    const target = req.body?.target ?? 'neu';
    if (target !== 'neu' && target !== 'vorher') throw new HttpError(400, 'target ungültig');
    return run(() => updates.install(target));
  });

  // the way without GitHub: manifest and signature as text, then the setup as a stream
  app.post<{ Body: { manifest?: unknown; signature?: unknown } }>('/api/updates/manifest', async (req) => {
    atServer(req);
    const { manifest, signature } = req.body ?? {};
    if (
      typeof manifest !== 'string' ||
      typeof signature !== 'string' ||
      manifest.length > 65_536 ||
      signature.length > 4096
    )
      throw new HttpError(400, 'Bitte manifest-….json und die zugehörige .sig auswählen.');
    return run(() => updates.importManifest(manifest, signature));
  });
  app.addContentTypeParser(SETUP_TYPE, (_req, payload, done) => done(null, payload));
  app.put('/api/updates/setup', async (req) => {
    atServer(req);
    const body = req.body as Readable | undefined;
    if (!body || typeof body.pipe !== 'function') throw new HttpError(415, 'Bitte das Setup (.exe) senden.');
    const file = join(updatesDir(updates.d.home), `auswahl-${randomBytes(6).toString('hex')}.part`);
    let size = 0;
    try {
      await pipeline(
        body,
        async function* (source) {
          for await (const chunk of source) {
            size += (chunk as Buffer).length;
            if (size > MAX_SETUP_BYTES) throw new HttpError(413, `Die Datei ist zu groß für ein ${APP_NAME}-Setup.`);
            yield chunk;
          }
        },
        createWriteStream(file),
      );
    } catch (e) {
      rmSync(file, { force: true });
      throw e;
    }
    return run(() => updates.importSetup(file));
  });
}
