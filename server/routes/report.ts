import { statSync } from 'node:fs';
import { release, type, version } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { ServerFacts } from '../../shared/report.ts';
import { LoginLimiter } from '../auth.ts';
import { backupStatus } from '../backup.ts';
import type { Config } from '../config.ts';
import { notedErrors } from '../errorLog.ts';
import { HttpError } from '../errors.ts';
import { VERSION } from '../version.ts';

/**
 * The server's part of the bug report. A fixed list: numbers, times and names of the program. Nothing from the notes, no
 * folder, no address, no name of a computer or a person. What is added here goes into tests/report.test.ts first.
 */
export function registerReportRoutes(app: FastifyInstance, db: DatabaseSync, cfg: Config): void {
  const count = (table: 'days' | 'files') =>
    (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  // The dialog asks once each time it is opened. The database works in the server's only thread, so a script or a tab
  // that asks without end would slow down saving for everyone. Same brake as at the sign-in; here every answer counts.
  const limiter = new LoginLimiter(30, 60_000);

  app.get('/api/report', async (req): Promise<ServerFacts> => {
    const client = req.socket.remoteAddress ?? '';
    if (limiter.blocked(client)) throw new HttpError(429, 'Zu viele Abrufe. Bitte eine Minute warten.');
    limiter.fail(client);
    // the server's own backup comes first; a target taken out of the list may still have an entry
    const [local, ...others] = backupStatus(db);
    const targets = others.filter((b) => cfg.backupTargets.includes(b.target));
    return {
      program: {
        version: VERSION,
        deployment: cfg.deployment,
        // version() says "Windows 11 Pro"; elsewhere it is the name of a kernel build
        os: process.platform === 'win32' ? `${version()} (${release()})` : `${type()} ${release()}`,
        node: process.versions.node,
      },
      scope: { days: count('days'), images: count('files'), dbBytes: statSync(join(cfg.home, 'lernpilot.db')).size },
      backup: {
        local: local ? { at: local.at, ok: local.ok, lastOk: local.lastOk ?? null } : null,
        targets: cfg.backupTargets.length,
        failed: targets.filter((b) => !b.ok).length,
        // of several targets the one that is furthest behind
        lastOk: targets.length ? targets.map((b) => b.lastOk ?? '').sort()[0] || null : null,
      },
      errors: notedErrors(cfg.home),
    };
  });
}
