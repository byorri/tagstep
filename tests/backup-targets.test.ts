import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runBackups } from '../server/backup.ts';
import { getSetting } from '../server/db.ts';
import { DOC_FORMAT } from '../shared/document.ts';
import { makeApp, para } from './helpers.ts';

const freshDir = () => mkdtempSync(join(tmpdir(), 'lernpilot-ziel-'));

describe('Zweites Sicherungsziel', () => {
  it('prüft ein neues Ziel, trägt es ein, sichert sofort dorthin und lässt die übrige Konfiguration stehen', async () => {
    const { app, h, home, cfg } = await makeApp();
    writeFileSync(join(home, 'config.json'), JSON.stringify({ allowedHosts: ['pc.example'] }));
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc: [para('p', 'Text')] },
    });
    const target = freshDir();
    const r = await app.inject({ method: 'POST', url: '/api/backups/targets', headers: h, payload: { path: target } });
    expect(r.statusCode).toBe(200);
    expect(r.json().results.map((x: { ok: boolean }) => x.ok)).toEqual([true, true]);
    expect(readdirSync(join(target, 'db')).filter((f) => f.endsWith('.sqlite'))).toHaveLength(1);
    expect(readdirSync(target).filter((f) => f.startsWith('.lernpilot-schreibtest'))).toEqual([]);
    expect(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))).toEqual({
      allowedHosts: ['pc.example'],
      backupTargets: [target],
    });
    expect(cfg.backupTargets).toEqual([target]);
    const status = (await app.inject({ method: 'GET', url: '/api/status', headers: h })).json();
    expect(status.backupTargets).toEqual([{ path: target, sameDrive: expect.any(Boolean) }]);
    expect(status.canEditTargets).toBe(true);

    const rm = await app.inject({
      method: 'POST',
      url: '/api/backups/targets/remove',
      headers: h,
      payload: { path: target },
    });
    expect(rm.statusCode).toBe(200);
    expect(cfg.backupTargets).toEqual([]);
    expect(existsSync(join(target, 'db'))).toBe(true); // backups already written stay where they are
  });

  it('lehnt ungeeignete Ziele ab und erlaubt Änderungen nur direkt am Server-PC', async () => {
    const { app, h, home } = await makeApp();
    const add = (path: unknown, headers: Record<string, string> = h) =>
      app.inject({ method: 'POST', url: '/api/backups/targets', headers, payload: { path } });
    const target = freshDir();
    expect((await add('relativ\\ordner')).statusCode).toBe(400);
    expect((await add(join(target, 'gibt-es-nicht'))).statusCode).toBe(400);
    expect((await add(join(home, 'backups'))).statusCode).toBe(400);
    expect((await add(home)).statusCode).toBe(400);
    expect((await add(123)).statusCode).toBe(400);
    expect((await add(target + '\u0000x')).statusCode).toBe(400);
    const remote = await add(target, { ...h, 'x-forwarded-for': '100.64.0.2' });
    expect(remote.statusCode).toBe(403);
    expect(remote.body).toContain('nur direkt am Server-PC');
    expect((await add(target)).statusCode).toBe(200);
    expect((await add(target)).statusCode).toBe(400); // already there
  });

  it('meldet ein nicht erreichbares Ziel, sichert lokal trotzdem und versucht es beim nächsten Lauf erneut', async () => {
    const { db, home } = await makeApp();
    const notADir = join(freshDir(), 'datei.txt');
    writeFileSync(notADir, 'kein Ordner');
    const first = await runBackups(db, home, [notADir], { retryDelayMs: 0 });
    expect(first?.map((r) => r.ok)).toEqual([true, false]);
    expect(first?.[1].error).toBeTruthy();
    const status = JSON.parse(getSetting(db, 'backup_status') ?? '[]');
    expect(status[0].lastOk).toBe(first?.[0].at);
    expect(status[1].lastOk).toBeUndefined();
    // the failed target keeps the fingerprint unsaved, so the next run does not skip
    expect(await runBackups(db, home, [notADir], { retryDelayMs: 0 })).not.toBeNull();
  });
});
