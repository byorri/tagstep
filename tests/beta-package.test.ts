// Server parts of the standalone Windows app (ADR 0007): port chosen once and kept, stop by token, backup before
// a schema migration or a version change.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { type AddressInfo, createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { MIGRATIONS, openDb, SCHEMA_VERSION } from '../server/db.ts';
import { acquireLock, releaseLock, runningServer } from '../server/instance.ts';
import { AUTO_PORTS, choosePort } from '../server/port.ts';
import { newestSnapshot, restoreBackup } from '../server/restore.ts';

const home = () => mkdtempSync(join(tmpdir(), 'lernpilot-beta-'));
const blockers: Server[] = [];
/** A port taken by another program. Any but AUTO_PORTS: servers in other test files try those at the same time. */
const takenPort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => resolve((s.address() as AddressInfo).port));
    blockers.push(s);
  });
const freeAll = () => Promise.all(blockers.splice(0).map((s) => new Promise((r) => s.close(r))));
afterEach(freeAll);

describe('Port automatisch (LERNPILOT_PORT=auto)', () => {
  it('nimmt den ersten freien Port der Reihe und merkt ihn sich', async () => {
    const h = home();
    const port = await choosePort(h, 0);
    expect(AUTO_PORTS).toContain(port);
    expect(JSON.parse(readFileSync(join(h, 'config.json'), 'utf8')).port).toBe(port);
  });
  it('behält den gemerkten Port, damit Entwürfe im Browser unter derselben Adresse bleiben', async () => {
    const port = await takenPort();
    await freeAll();
    expect(await choosePort(home(), port)).toBe(port);
  });
  it('weicht aus, wenn ein fremdes Programm den gemerkten Port belegt, und behält andere Einstellungen', async () => {
    const h = home();
    const taken = await takenPort();
    writeFileSync(join(h, 'config.json'), JSON.stringify({ port: taken, backupTargets: ['X:\\s'] }));
    const port = await choosePort(h, taken);
    expect(port).not.toBe(taken);
    expect(JSON.parse(readFileSync(join(h, 'config.json'), 'utf8'))).toEqual({ port, backupTargets: ['X:\\s'] });
  });
  it('nach einem verlorenen Wettlauf nicht derselbe Port (zweite Installation startet gleichzeitig)', async () => {
    const h = home();
    const first = await choosePort(h, 0);
    expect(await choosePort(h, 0, first)).not.toBe(first);
  });
  it('nie die Ports der Installation aus dem Quellcode und der Tests', () => {
    for (const p of [8430, 8436, 8441, 8449]) expect(AUTO_PORTS).not.toContain(p);
  });
  it('liest "auto" aus der Umgebung, sonst bleibt alles wie bisher', () => {
    const h = home();
    vi.stubEnv('LERNPILOT_PORT', 'auto');
    expect(loadConfig(h).port).toBe(0);
    writeFileSync(join(h, 'config.json'), JSON.stringify({ port: 8463 }));
    expect(loadConfig(h).port).toBe(8463);
    vi.stubEnv('LERNPILOT_PORT', '8455');
    expect(loadConfig(h).port).toBe(8455);
    vi.unstubAllEnvs();
  });
});

describe('Beenden über den Starter', () => {
  const TOKEN = 'a'.repeat(48);
  const app = async (control?: { token: string; stop: () => void }) => {
    const h = home();
    return buildApp(openDb(join(h, 'lernpilot.db')), loadConfig(h, { backupTargets: [] }), {
      webRoot: join(h, 'no-web'),
      control,
    });
  };
  const stopReq = (token: string, host = 'localhost:8460') => ({
    method: 'POST' as const,
    url: '/api/control/stop',
    headers: { host, origin: `http://${host}`, 'x-lernpilot-control': token },
    remoteAddress: '127.0.0.1',
  });
  it('gibt es ohne Token nicht', async () => {
    expect((await (await app()).inject(stopReq(TOKEN))).statusCode).toBe(404);
  });
  it('lehnt ein falsches Token und fremde Rechner ab, beendet mit dem richtigen', async () => {
    const stop = vi.fn();
    const a = await app({ token: TOKEN, stop });
    expect((await a.inject(stopReq('b'.repeat(48)))).statusCode).toBe(403);
    expect((await a.inject(stopReq(TOKEN.slice(1)))).statusCode).toBe(403);
    expect((await a.inject({ ...stopReq(TOKEN), remoteAddress: '100.64.0.7' })).statusCode).toBe(403);
    expect((await a.inject(stopReq(TOKEN, 'pc.tail1234.ts.net'))).statusCode).toBe(403);
    expect(stop).not.toHaveBeenCalled();
    expect((await a.inject(stopReq(TOKEN))).statusCode).toBe(202);
    await new Promise((r) => setTimeout(r, 10));
    expect(stop).toHaveBeenCalledOnce();
  });
  it('braucht kein Login, aber die eigene Seite als Herkunft (Schutz vor fremden Seiten)', async () => {
    const stop = vi.fn();
    const a = await app({ token: TOKEN, stop });
    const r = await a.inject({
      ...stopReq(TOKEN),
      headers: { ...stopReq(TOKEN).headers, origin: 'https://evil.example' },
    });
    expect(r.statusCode).toBe(403);
    expect(stop).not.toHaveBeenCalled();
  });
});

describe('Sicherung vor einem Update', () => {
  const snaps = (h: string) =>
    existsSync(join(h, 'backups', 'db'))
      ? readdirSync(join(h, 'backups', 'db')).filter((f) => f.endsWith('.sqlite'))
      : [];
  const oldSchema = (h: string) => {
    const db = new DatabaseSync(join(h, 'lernpilot.db'));
    const first = MIGRATIONS[0];
    if (typeof first === 'string') db.exec(first);
    else first(db);
    db.exec(
      "PRAGMA user_version = 1; INSERT INTO days (date, revision, doc, meta, created_at, updated_at) VALUES ('2026-01-05', 3, '[]', '{}', 'x', 'x')",
    );
    db.close();
  };

  it('legt vor der Migration einen Stand mit dem alten Schema an, der sich wiederherstellen lässt', async () => {
    const h = home();
    oldSchema(h);
    openDb(join(h, 'lernpilot.db'), { appVersion: '9.9.9' }).close();
    const [snap] = snaps(h);
    expect(snap).toMatch(/^lernpilot-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-vor-9\.9\.9\.sqlite$/);
    const copy = new DatabaseSync(join(h, 'backups', 'db', snap), { readOnly: true });
    expect((copy.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(1);
    expect((copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check).toBe('ok');
    copy.close();
    const r = await restoreBackup(h, join(h, 'backups'), snap);
    expect(r.days).toBe(1);
  });
  it('auch bei einem Versionswechsel ohne neues Schema, nicht bei gleicher Version und nicht bei neuen Daten', () => {
    const h = home();
    openDb(join(h, 'lernpilot.db'), { appVersion: '1.0.0' }).close();
    expect(snaps(h)).toEqual([]); // empty, new database
    const db = openDb(join(h, 'lernpilot.db'), { appVersion: '1.0.0' });
    db.exec(
      "INSERT INTO days (date, revision, doc, meta, created_at, updated_at) VALUES ('2026-01-05', 1, '[]', '{}', 'x', 'x')",
    );
    db.close();
    openDb(join(h, 'lernpilot.db'), { appVersion: '1.0.0' }).close();
    expect(snaps(h)).toEqual([]);
    openDb(join(h, 'lernpilot.db'), { appVersion: '1.1.0' }).close();
    expect(snaps(h)).toHaveLength(1);
    expect(snaps(h)[0]).toMatch(/-vor-1\.1\.0\.sqlite$/);
  });
  const withDay = (h: string, appVersion: string, rev = 1) => {
    const db = openDb(join(h, 'lernpilot.db'), { appVersion });
    db.exec(
      `INSERT OR REPLACE INTO days (date, revision, doc, meta, created_at, updated_at) VALUES ('2026-01-05', ${rev}, '[]', '{}', 'x', 'x${rev}')`,
    );
    db.close();
  };
  it('Wiederherstellen hält die Sperre und gibt sie danach frei, auch nach einem Fehler', async () => {
    const h = home();
    withDay(h, '1.0.0');
    openDb(join(h, 'lernpilot.db'), { appVersion: '2.0.0' }).close();
    const snap = snaps(h)[0];
    await restoreBackup(h, join(h, 'backups'), snap);
    expect(runningServer(h)).toBeNull();
    writeFileSync(join(h, 'backups', 'db', 'lernpilot-2026-12-17T08-00-00Z.sqlite'), 'kaputt');
    await expect(restoreBackup(h, join(h, 'backups'), 'lernpilot-2026-12-17T08-00-00Z.sqlite')).rejects.toThrow();
    expect(runningServer(h)).toBeNull();
    expect(await acquireLock(h)).toBeNull();
    releaseLock(h);
  });
  it('„neuester Stand“ nach der Zeit, nicht nach dem Namen (mit und ohne Millisekunden)', () => {
    expect(
      newestSnapshot(['lernpilot-2026-12-17T08-00-00Z.sqlite', 'lernpilot-2026-12-17T08-00-00.900Z-vor-2.0.0.sqlite']),
    ).toBe('lernpilot-2026-12-17T08-00-00.900Z-vor-2.0.0.sqlite');
    expect(
      newestSnapshot(['lernpilot-2026-12-17T08-00-01Z.sqlite', 'lernpilot-2026-12-17T08-00-00.900Z-vor-2.0.0.sqlite']),
    ).toBe('lernpilot-2026-12-17T08-00-01Z.sqlite');
  });
  it('eine abgebrochene Sicherung zählt nicht: neu, vollständig, ohne Rest', () => {
    const h = home();
    withDay(h, '1.0.0');
    mkdirSync(join(h, 'backups', 'db'), { recursive: true });
    writeFileSync(join(h, 'backups', 'db', 'lernpilot-2026-12-17T08-00-00Z-vor-2.0.0.sqlite'), 'halb geschrieben');
    writeFileSync(join(h, 'backups', 'db', 'lernpilot-2026-12-17T08-00-01Z-vor-2.0.0.sqlite.tmp'), 'Rest');
    openDb(join(h, 'lernpilot.db'), { appVersion: '2.0.0' }).close();
    const good = snaps(h).filter((f) => f !== 'lernpilot-2026-12-17T08-00-00Z-vor-2.0.0.sqlite');
    expect(good).toHaveLength(1);
    const copy = new DatabaseSync(join(h, 'backups', 'db', good[0]), { readOnly: true });
    expect((copy.prepare('SELECT count(*) AS n FROM days').get() as { n: number }).n).toBe(1);
    copy.close();
    expect(readdirSync(join(h, 'backups', 'db')).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
  it('Update, Rückweg, neue Einträge, Update noch einmal: eine zweite Sicherung mit den neuen Einträgen', () => {
    const h = home();
    withDay(h, '1.0.0');
    openDb(join(h, 'lernpilot.db'), { appVersion: '2.0.0' }).close();
    withDay(h, '1.0.0', 2); // back on 1.0.0, edited
    openDb(join(h, 'lernpilot.db'), { appVersion: '2.0.0' }).close();
    expect(snaps(h).filter((f) => f.endsWith('-vor-2.0.0.sqlite'))).toHaveLength(2);
  });
  it('gleicher Stand, beliebig viele Fehlstarts (auch Tage später): genau eine Sicherung', () => {
    const h = home();
    withDay(h, '1.0.0');
    for (let i = 0; i < 3; i++) {
      openDb(join(h, 'lernpilot.db'), { appVersion: '2.0.0' }).close();
      const back = new DatabaseSync(join(h, 'lernpilot.db'));
      back.exec("UPDATE settings SET value = '1.0.0' WHERE key = 'app_version'"); // the start failed after the copy
      back.close();
      for (const f of snaps(h)) utimesSync(join(h, 'backups', 'db', f), new Date(2026, 0, 1), new Date(2026, 0, 1));
    }
    expect(snaps(h)).toHaveLength(1);
  });
  it('beim ersten Start einer Version mit Daten ohne Versionsangabe (Update von 0.6.0)', () => {
    const h = home();
    const db = openDb(join(h, 'lernpilot.db')); // as 0.6.0 opened it: no app_version
    db.exec(
      "INSERT INTO days (date, revision, doc, meta, created_at, updated_at) VALUES ('2026-01-05', 1, '[]', '{}', 'x', 'x')",
    );
    db.close();
    openDb(join(h, 'lernpilot.db'), { appVersion: '0.7.0' }).close();
    expect(snaps(h)).toHaveLength(1);
  });
  it('keine Sicherung, wenn die Datenbank neuer ist (Start wird abgelehnt), und keine Kette bei Neustarts', () => {
    const h = home();
    const db = openDb(join(h, 'lernpilot.db'), { appVersion: '1.0.0' });
    db.exec(
      "INSERT INTO days (date, revision, doc, meta, created_at, updated_at) VALUES ('2026-01-05', 1, '[]', '{}', 'x', 'x')",
    );
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`);
    db.close();
    expect(() => openDb(join(h, 'lernpilot.db'), { appVersion: '0.9.0' })).toThrow(/neuer/);
    expect(snaps(h)).toEqual([]);
    const fix = new DatabaseSync(join(h, 'lernpilot.db'));
    fix.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
    fix.close();
    // a start that fails after the snapshot (and is retried by a restart policy) does not add one per try
    openDb(join(h, 'lernpilot.db'), { appVersion: '2.0.0' }).close();
    const again = new DatabaseSync(join(h, 'lernpilot.db'));
    again.exec("UPDATE settings SET value = '1.0.0' WHERE key = 'app_version'");
    again.close();
    openDb(join(h, 'lernpilot.db'), { appVersion: '2.0.0' }).close();
    expect(snaps(h)).toHaveLength(1);
  });
  it('bleibt beim Aufräumen erhalten und stört die Auswahl des neuesten Stands nicht', async () => {
    const { snapshotsToRemove } = await import('../server/backup.ts');
    const old = 'lernpilot-2025-01-01T10-00-00Z-vor-0.7.0.sqlite';
    expect(
      snapshotsToRemove([old, 'lernpilot-2026-12-01T10-00-00Z.sqlite'], Date.parse('2026-12-17T00:00:00Z')),
    ).not.toContain(old);
    expect([old, 'lernpilot-2026-12-01T10-00-00Z.sqlite'].sort().at(-1)).toBe('lernpilot-2026-12-01T10-00-00Z.sqlite');
  });
  it('Schema bleibt', () => expect(SCHEMA_VERSION).toBe(MIGRATIONS.length));
});
