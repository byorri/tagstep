import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { today } from '../../shared/calendar.ts';
import { passwordChange } from '../auth.ts';
import { backupStatus, runBackups } from '../backup.ts';
import { checkBackupTarget, sameDrive, saveBackupTargets } from '../backupTargets.ts';
import type { Config } from '../config.ts';
import { getSetting } from '../db.ts';
import { HttpError } from '../errors.ts';
import { writeExport } from '../export.ts';
import { lastRestore } from '../restore.ts';
import { isLocalDirect } from '../security.ts';
import { parseRange } from '../validation.ts';
import { VERSION } from '../version.ts';

export function registerOperationRoutes(app: FastifyInstance, db: DatabaseSync, cfg: Config): void {
  app.get('/api/status', async (req) => ({
    version: VERSION,
    backups: backupStatus(db),
    backupCheckedAt: getSetting(db, 'backup_checked_at') ?? null,
    extraTargets: cfg.backupTargets.length,
    backupTargets: cfg.backupTargets.map((path) => ({ path, sameDrive: sameDrive(cfg.home, path) })),
    canEditTargets: isLocalDirect(req) && !cfg.targetsFromEnv,
    targetsFromEnv: cfg.targetsFromEnv,
    deployment: cfg.deployment,
    lastRestore: lastRestore(db),
    passwordChange: passwordChange(db),
  }));

  app.post('/api/backups/run', async () =>
    runBackups(db, cfg.home, cfg.backupTargets, { force: true, copyTimeoutMs: 60_000 }),
  );

  // where the server writes is changed only at the PC itself, never from a phone or over Tailscale
  const localOnly = (req: FastifyRequest) => {
    if (cfg.targetsFromEnv)
      throw new HttpError(
        403,
        'Die Sicherungsziele sind in der Server-Konfiguration festgelegt (LERNPILOT_BACKUP_TARGETS)',
      );
    if (!isLocalDirect(req))
      throw new HttpError(403, 'Sicherungsziele lassen sich nur direkt am Server-PC (localhost) ändern');
  };

  app.post<{ Body: { path?: unknown } }>('/api/backups/targets', async (req) => {
    localOnly(req);
    const target = await checkBackupTarget(cfg.home, req.body?.path, cfg.backupTargets);
    saveBackupTargets(cfg.home, [...cfg.backupTargets, target]);
    cfg.backupTargets = [...cfg.backupTargets, target]; // the hourly backup reads cfg, so it takes the new target
    return {
      target,
      sameDrive: sameDrive(cfg.home, target),
      results: await runBackups(db, cfg.home, cfg.backupTargets, { force: true, copyTimeoutMs: 60_000 }),
    };
  });

  app.post<{ Body: { path?: unknown } }>('/api/backups/targets/remove', async (req) => {
    localOnly(req);
    const left = cfg.backupTargets.filter((t) => t !== req.body?.path);
    if (left.length === cfg.backupTargets.length) throw new HttpError(404, 'Ziel nicht eingetragen');
    saveBackupTargets(cfg.home, left);
    cfg.backupTargets = left; // the backups already written there stay
    return { ok: true };
  });

  // streamed: the export holds every image and may be far larger than memory should hold at once
  app.get<{ Querystring: Record<string, unknown> }>('/api/export.zip', async (req, reply) => {
    const range = parseRange(req.query); // before hijack, so a bad range still answers 400
    const name = !range
      ? `tagstep-export-${today()}`
      : range.from === range.to
        ? `tagstep-${range.from}`
        : `tagstep-${range.from}_bis_${range.to}`;
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${name}.zip"`,
      'Cache-Control': 'no-store',
    });
    await writeExport(db, cfg.home, reply.raw, range);
  });
}
