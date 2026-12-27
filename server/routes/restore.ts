import { randomBytes } from 'node:crypto';
import { createWriteStream, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { today } from '../../shared/calendar.ts';
import { guessKey, LoginLimiter, verifyPassword } from '../auth.ts';
import { localBackupDir } from '../backup.ts';
import { type BackupCheck, checkBackup, listSnapshots } from '../backupCheck.ts';
import { extractBackupFile, workDir, writeBackupFile } from '../backupFile.ts';
import type { Config } from '../config.ts';
import { getSetting } from '../db.ts';
import { noteError } from '../errorLog.ts';
import { HttpError } from '../errors.ts';
import { filesDir } from '../files.ts';
import {
  applyRestore,
  lastRestore,
  type PreparedRestore,
  prepareRestore,
  type RestoreSource,
  undoLastRestore,
} from '../restore.ts';

/** an uploaded backup file may be this large; it unpacks to at most 32 GB (backupFile.ts) */
const MAX_UPLOAD_BYTES = 16 * 1024 ** 3;
/** a check older than this has to be repeated: the data may have changed meanwhile */
const CHECK_VALID_MS = 60 * 60_000;

type Pending = { id: string; dir: string; prepared: PreparedRestore; at: number; manifestAt?: string };

/** The restore dialog: sources, check, apply, undo; and the backup file to download (ADR 0010). */
export function registerRestoreRoutes(app: FastifyInstance, db: DatabaseSync, cfg: Config): void {
  // leftovers of a server that stopped during a check or a download: nothing in there is needed any more
  rmSync(join(cfg.home, 'tmp'), { recursive: true, force: true });
  let pending: Pending | null = null;
  let busy = false;

  const drop = () => {
    if (pending) rmSync(pending.dir, { recursive: true, force: true });
    pending = null;
  };
  /** one check or restore at a time; the next check replaces the previous one */
  const exclusive = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (busy) throw new HttpError(409, 'Gerade läuft schon eine Prüfung oder Wiederherstellung. Bitte kurz warten.');
    busy = true;
    try {
      return await fn();
    } finally {
      busy = false;
    }
  };
  const limiter = new LoginLimiter();
  const confirm = (req: FastifyRequest, password: unknown) => {
    const stored = getSetting(db, 'password');
    const client = guessKey(req.socket.remoteAddress, stored);
    if (limiter.blocked(client)) throw new HttpError(429, 'Zu viele Fehlversuche. Bitte 15 Minuten warten.');
    // 403, not 401: a wrong password here must not look like a lost sign-in to the app
    if (!stored || typeof password !== 'string' || !verifyPassword(password, stored)) {
      limiter.fail(client);
      throw new HttpError(403, 'Das Passwort stimmt nicht.');
    }
    limiter.reset(client);
  };

  const plan = (p: Pending) => {
    const { check, source } = p.prepared;
    const changed = check.content?.lastChange ?? '';
    const current = db
      .prepare(
        "SELECT count(*) FILTER (WHERE doc != '[]') AS days, count(*) FILTER (WHERE updated_at > ? AND doc != '[]') AS newer, max(updated_at) AS lastChange FROM days",
      )
      .get(changed) as { days: number; newer: number; lastChange: string | null };
    return {
      id: p.id,
      source,
      problems: check.problems,
      missingFiles: check.missingFiles.length,
      missingExamples: check.missingFiles.slice(0, 5),
      externalImages: check.externalImages,
      content: check.content,
      current,
    };
  };

  const prepare = async (snapshot: string, fileDirs: string[], source: RestoreSource, dir: string, id: string) => {
    const prepared = await prepareRestore(snapshot, fileDirs, source, join(dir, 'arbeitskopie.sqlite'));
    pending = { id, dir, prepared, at: Date.now() };
    return plan(pending);
  };

  const newCheck = () => {
    drop();
    const id = randomBytes(12).toString('hex');
    return { id, dir: workDir(cfg.home, `pruefung-${id}`) };
  };

  /** where a snapshot is and which folders hold its files; only what the folder lists, a name never becomes a path */
  const locate = (target: unknown, name: unknown) => {
    const backupDir =
      target === undefined || target === null ? localBackupDir(cfg.home) : cfg.backupTargets.find((t) => t === target);
    if (!backupDir) throw new HttpError(404, 'Dieses Sicherungsziel ist nicht eingetragen.');
    const info = listSnapshots(backupDir).find((s) => s.name === name);
    if (!info) throw new HttpError(404, 'Diesen Sicherungsstand gibt es nicht.');
    return { backupDir, info, fileDirs: [join(backupDir, 'files'), filesDir(cfg.home)] };
  };

  const completeness = new Map<string, Pick<BackupCheck, 'problems' | 'missingFiles'> & { days: number | null }>();
  /** The snapshots of one backup folder with what a quick check finds; a snapshot never changes, so it is kept. */
  const describe = async (backupDir: string) => {
    const out = [];
    for (const s of listSnapshots(backupDir)) {
      const path = join(backupDir, 'db', s.name);
      const key = `${path}|${s.size}|${statSync(path).mtimeMs}`;
      let c = completeness.get(key);
      if (!c) {
        const r = await checkBackup(path, [join(backupDir, 'files'), filesDir(cfg.home)], { verify: false });
        c = { problems: r.problems, missingFiles: r.missingFiles, days: r.content?.days ?? null };
        completeness.set(key, c);
      }
      out.push({ ...s, days: c.days, problems: c.problems, missingFiles: c.missingFiles.length });
    }
    return out;
  };

  // a page that lost its connection during a restore asks here whether it is still running or went through
  app.get('/api/restore/state', async () => ({ busy, last: lastRestore(db) }));

  app.get('/api/restore/sources', async () => {
    const targets = [];
    for (const path of cfg.backupTargets) {
      try {
        targets.push({ path, snapshots: await describe(path) });
      } catch (e) {
        targets.push({ path, snapshots: [], error: `Nicht erreichbar: ${(e as Error).message}` });
      }
    }
    return { local: await describe(localBackupDir(cfg.home)), targets, last: lastRestore(db) };
  });

  app.post<{ Body: { target?: unknown; name?: unknown } }>('/api/restore/check', async (req) =>
    exclusive(async () => {
      const { backupDir, info, fileDirs } = locate(req.body?.target, req.body?.name);
      const { id, dir } = newCheck();
      return prepare(
        join(backupDir, 'db', info.name),
        fileDirs,
        {
          kind: info.kind,
          at: info.at,
          ...(info.version ? { version: info.version } : {}),
          ...(typeof req.body?.target === 'string' ? { target: req.body.target } : {}),
        },
        dir,
        id,
      );
    }),
  );

  // the body is the file itself, streamed to disk: a backup with many pictures is far larger than memory should hold
  app.addContentTypeParser('application/zip', (_req, payload, done) => done(null, payload));
  app.put('/api/restore/file', async (req) =>
    exclusive(async () => {
      const body = req.body as Readable | undefined;
      if (!body || typeof body.pipe !== 'function')
        throw new HttpError(415, 'Bitte eine Sicherungsdatei (.zip) senden.');
      const { id, dir } = newCheck();
      const zip = join(dir, 'hochgeladen.zip');
      let size = 0;
      try {
        await pipeline(
          body,
          async function* (source) {
            for await (const chunk of source) {
              size += (chunk as Buffer).length;
              if (size > MAX_UPLOAD_BYTES) throw new HttpError(413, 'Die Datei ist größer als 16 GB.');
              yield chunk;
            }
          },
          createWriteStream(zip),
        );
        const extracted = await extractBackupFile(zip, dir);
        rmSync(zip, { force: true });
        const m = extracted.manifest;
        const result = await prepare(
          extracted.dbPath,
          [join(dir, 'files'), filesDir(cfg.home)],
          {
            kind: 'datei',
            at: m?.createdAt ?? null,
            ...(m ? { version: m.appVersion, deployment: m.deployment } : {}),
          },
          dir,
          id,
        );
        return result;
      } catch (e) {
        drop();
        rmSync(dir, { recursive: true, force: true });
        if (e instanceof HttpError) throw e;
        throw new HttpError(422, (e as Error).message);
      }
    }),
  );

  app.post<{ Body: { id?: unknown; password?: unknown; allowIncomplete?: unknown } }>(
    '/api/restore/apply',
    async (req) =>
      exclusive(async () => {
        confirm(req, req.body?.password);
        const p = pending;
        if (!p || p.id !== req.body?.id || Date.now() - p.at > CHECK_VALID_MS)
          throw new HttpError(410, 'Die Prüfung ist abgelaufen. Bitte die Sicherung erneut prüfen.');
        try {
          return await applyRestore(db, cfg.home, p.prepared, { allowIncomplete: req.body?.allowIncomplete === true });
        } catch (e) {
          throw new HttpError(422, (e as Error).message);
        } finally {
          drop();
        }
      }),
  );

  app.post<{ Body: { password?: unknown } }>('/api/restore/undo', async (req) =>
    exclusive(async () => {
      confirm(req, req.body?.password);
      drop();
      const dir = workDir(cfg.home, `rueckgaengig-${randomBytes(6).toString('hex')}`);
      try {
        return await undoLastRestore(db, cfg.home, join(dir, 'arbeitskopie.sqlite'));
      } catch (e) {
        throw new HttpError(422, (e as Error).message);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }),
  );

  // streamed like the export; the database copy is made and checked before the first byte goes out
  app.get('/api/backup.zip', async (_req, reply) => {
    await writeBackupFile(db, cfg.home, cfg.deployment, () => {
      reply.hijack();
      reply.raw.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="tagstep-sicherung-${today()}.zip"`,
        'Cache-Control': 'no-store',
      });
      return reply.raw;
    }).catch((e) => {
      if (!reply.raw.headersSent)
        throw new HttpError(503, `Die Sicherungsdatei ließ sich nicht erstellen: ${(e as Error).message}`);
      // after hijack nothing can answer any more; the cut-off download is the signal
      noteError(cfg.home, 'Server', e, 'GET /api/backup.zip');
    });
  });
}
