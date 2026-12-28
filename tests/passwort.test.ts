// A new password without the old one (ADR 0018): set by a program on the host, never through a route of the server.
// The program runs here as it does for a user, next to a server on the same invented notes.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../server/app.ts';
import { passwordChange, setPassword, verifyPassword } from '../server/auth.ts';
import { loadConfig } from '../server/config.ts';
import { getSetting, openDb } from '../server/db.ts';
import { checkResetAccess, resetPassword } from '../server/passwordReset.ts';
import { restoreBackupFile } from '../server/restore.ts';
import { newSetupCode } from '../server/setupCode.ts';
import { DOC_FORMAT } from '../shared/document.ts';
import { makeApp, ORIGIN, para } from './helpers.ts';
import { seedNotes } from './notes-fixture.ts';

type App = Awaited<ReturnType<typeof makeApp>>;

const OLD = 'geheim-123'; // set by makeApp
const NEW = 'neues-Passwort-456';
const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'passwort.ts');
const local = { host: 'localhost:8430', origin: ORIGIN };
const linuxTerminal = process.platform === 'linux' && spawnSync('script', ['--version']).status === 0;

const folder = () => mkdtempSync(join(tmpdir(), 'lernpilot-passwort-'));
const env = (home: string) => ({ ...process.env, LERNPILOT_HOME: home, NODE_OPTIONS: '' });

/** Runs the program like the Windows starter: the password goes in through standard input. */
function reset(home: string, input: string | Buffer, args = ['--stdin']) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { env: env(home), input, encoding: 'utf8' });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

const login = async (app: App['app'], password: string) =>
  (await app.inject({ method: 'POST', url: '/api/login', headers: local, payload: { password } })).statusCode;

/** A server with notes, pictures and versions, and the calls of a signed-in device. */
async function seeded() {
  const a = await makeApp();
  const { files } = await seedNotes(async (method, url, body, contentType) => {
    const r = await a.app.inject({
      method: method as 'GET',
      url,
      headers: contentType ? { ...a.h, 'content-type': contentType } : a.h,
      ...(body === undefined ? {} : { payload: body as string }),
    });
    return { status: r.statusCode, json: r.body ? r.json() : null };
  });
  return { ...a, files };
}

/** Every row of every table, except the password and the sign-ins. */
function rows(home: string) {
  const db = new DatabaseSync(join(home, 'lernpilot.db'), { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
      name: string;
    }[];
    return Object.fromEntries(
      tables
        .filter(({ name }) => name !== 'sessions')
        .map(({ name }) => [
          name,
          db.prepare(`SELECT * FROM "${name}"${name === 'settings' ? " WHERE key != 'password'" : ''}`).all(),
        ]),
    );
  } finally {
    db.close();
  }
}

/** Every file of the data folder with its content, except the database itself. */
const filesOf = (home: string) =>
  readdirSync(home, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && !f.name.startsWith('lernpilot.db'))
    .map((f) => join(f.parentPath, f.name))
    .sort()
    .map((f) => [f, createHash('sha256').update(readFileSync(f)).digest('hex')]);

describe('Neues Passwort neben dem laufenden Server', () => {
  it('ändert nur das Passwort und die Anmeldungen, sonst keine Zeile und keine Datei', async () => {
    const a = await seeded();
    expect((await a.app.inject({ method: 'POST', url: '/api/backups/run', headers: a.h })).statusCode).toBe(200);
    const before = { rows: rows(a.home), files: filesOf(a.home) };
    expect(before.rows.days.length).toBeGreaterThan(0);
    expect(before.rows.revisions.length).toBeGreaterThan(0);
    expect(before.files.length).toBeGreaterThan(a.files.length); // pictures and the backup
    const second = await a.app.inject({
      method: 'POST',
      url: '/api/login',
      headers: local,
      payload: { password: OLD },
    });
    const cookies = [a.h.cookie, String(second.headers['set-cookie']).split(';')[0]];

    expect(reset(a.home, NEW)).toEqual({ status: 0, out: 'Passwort geändert.\n', err: '' });

    expect({ rows: rows(a.home), files: filesOf(a.home) }).toEqual(before);
    expect(a.db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    for (const cookie of cookies) {
      const r = await a.app.inject({ method: 'GET', url: '/api/status', headers: { ...local, cookie } });
      expect(r.statusCode).toBe(401);
    }
    expect(await login(a.app, OLD)).toBe(401);
    expect(await login(a.app, NEW)).toBe(200);
  });

  it('zeigt danach, dass am Rechner zurückgesetzt wurde', async () => {
    const a = await makeApp();
    const status = async (password: string) => {
      const r = await a.app.inject({ method: 'POST', url: '/api/login', headers: local, payload: { password } });
      const cookie = String(r.headers['set-cookie']).split(';')[0];
      return (await a.app.inject({ method: 'GET', url: '/api/status', headers: { ...local, cookie } })).json();
    };
    expect((await status(OLD)).passwordChange).toMatchObject({ origin: 'einrichtung' });
    const start = new Date().toISOString();
    expect(reset(a.home, NEW).status).toBe(0);
    const change = (await status(NEW)).passwordChange;
    expect(change.origin).toBe('rechner');
    expect(change.at >= start).toBe(true);
    const cookie = String(
      (await a.app.inject({ method: 'POST', url: '/api/login', headers: local, payload: { password: NEW } })).headers[
        'set-cookie'
      ],
    ).split(';')[0];
    await a.app.inject({
      method: 'POST',
      url: '/api/password',
      headers: { ...local, cookie },
      payload: { current: NEW, next: 'noch-ein-Passwort' },
    });
    expect((await status('noch-ein-Passwort')).passwordChange.origin).toBe('app');
  });

  it('gilt sofort, auch wenn das alte vorher zu oft falsch eingegeben wurde', async () => {
    const a = await makeApp();
    for (let i = 0; i < 10; i++) expect(await login(a.app, `falsch-${i}`)).toBe(401);
    expect(await login(a.app, OLD)).toBe(429);
    expect(reset(a.home, NEW).status).toBe(0);
    expect(await login(a.app, NEW)).toBe(200);
    // the brake itself stays: guessing the new password is counted from the start
    for (let i = 0; i < 10; i++) expect(await login(a.app, `falsch-${i}`)).toBe(401);
    expect(await login(a.app, NEW)).toBe(429);
  });

  it('verliert nichts, was gleichzeitig gespeichert wird', async () => {
    const a = await makeApp();
    let running = true;
    const child = spawn(process.execPath, [SCRIPT, '--stdin'], { env: env(a.home) });
    child.stdin.end(NEW);
    const done = new Promise<number | null>((resolve) =>
      child.once('close', (status) => {
        running = false;
        resolve(status);
      }),
    );
    let saved = 0;
    let cookie = a.h.cookie;
    while (running || saved < 20) {
      const r = await a.app.inject({
        method: 'PUT',
        url: '/api/days/2026-12-14',
        headers: { ...local, cookie },
        payload: { baseRevision: saved, format: DOC_FORMAT, doc: [para('p1', `Stand ${saved + 1}`)], meta: {} },
      });
      if (r.statusCode === 401) {
        const again = await a.app.inject({
          method: 'POST',
          url: '/api/login',
          headers: local,
          payload: { password: NEW },
        });
        expect(again.statusCode).toBe(200);
        cookie = String(again.headers['set-cookie']).split(';')[0];
        continue; // like the app: the same text is sent again after signing in
      }
      expect(r.statusCode).toBe(200);
      saved++;
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(await done).toBe(0);
    const day = (
      await a.app.inject({ method: 'GET', url: '/api/days/2026-12-14', headers: { ...local, cookie } })
    ).json();
    expect(day.revision).toBe(saved);
    expect(JSON.stringify(day.doc)).toContain(`Stand ${saved}`);
    expect(a.db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
  });

  it('bricht ab, wenn die Daten belegt bleiben, und das alte Passwort gilt weiter', async () => {
    const a = await makeApp();
    a.db.exec('BEGIN IMMEDIATE');
    const r = reset(a.home, NEW);
    a.db.exec('COMMIT');
    expect(r.status).toBe(1);
    expect(r.err).toContain('gerade belegt');
    expect(await login(a.app, OLD)).toBe(200);
  }, 20_000);
});

describe('Neues Passwort ohne laufenden Server', () => {
  it('gilt beim nächsten Start und bleibt nach dem Wiederherstellen einer älteren Sicherung', async () => {
    const a = await seeded();
    const zip = join(folder(), 'sicherung.zip');
    writeFileSync(zip, (await a.app.inject({ method: 'GET', url: '/api/backup.zip', headers: a.h })).rawPayload);
    await a.app.close();
    a.db.close();
    expect(reset(a.home, NEW).status).toBe(0);
    await restoreBackupFile(a.home, zip);
    const b = await makeApp({ home: a.home, password: NEW });
    expect(passwordChange(b.db)?.origin).toBe('rechner');
    expect(await login(b.app, NEW)).toBe(200);
    expect(await login(b.app, OLD)).toBe(401);
  });

  it('legt auch das erste Passwort fest, danach gilt der Einrichtungscode nicht mehr', async () => {
    const home = folder();
    const db = openDb(join(home, 'lernpilot.db'));
    const setupCode = newSetupCode(home);
    const app = await buildApp(db, loadConfig(home, {}), { webRoot: join(home, 'no-web'), setupCode });
    expect(reset(home, NEW).status).toBe(0);
    const payload = { password: OLD, code: setupCode };
    expect((await app.inject({ method: 'POST', url: '/api/setup', headers: local, payload })).statusCode).toBe(409);
    expect(await login(app, NEW)).toBe(200);
  });

  it('ein Passwort aus einer älteren Version gilt weiter, nur ohne Zeitpunkt', async () => {
    const a = await makeApp();
    const [alg, n, salt, hash] = (getSetting(a.db, 'password') ?? '').split('$');
    a.db.prepare("UPDATE settings SET value = ? WHERE key = 'password'").run([alg, n, salt, hash].join('$'));
    expect(passwordChange(a.db)).toBeNull();
    expect(await login(a.app, OLD)).toBe(200);
  });
});

describe('Wer das Passwort neu setzen darf', () => {
  it('kein Weg über das Netz: ohne Anmeldung ändert keine Route das Passwort', async () => {
    const a = await makeApp();
    const stored = getSetting(a.db, 'password');
    const payload = { password: NEW, next: NEW, current: '', code: '', reset: true };
    for (const url of ['/api/password', '/api/setup', '/api/password/window', '/api/password/reset', '/api/reset'])
      for (const method of ['POST', 'PUT'] as const)
        expect((await a.app.inject({ method, url, headers: local, payload })).statusCode, url).toBeGreaterThan(400);
    expect(getSetting(a.db, 'password')).toBe(stored);
  });

  it('das Fenster der Windows-App öffnet nur eine Anfrage direkt am PC, und sie nimmt kein Passwort an', async () => {
    const home = folder();
    const db = openDb(join(home, 'lernpilot.db'));
    setPassword(db, OLD);
    const stored = getSetting(db, 'password');
    let shown = 0;
    const app = await buildApp(db, loadConfig(home, { backupTargets: [], allowedHosts: ['pc.example.org'] }), {
      webRoot: join(home, 'no-web'),
      showResetWindow: () => shown++,
    });
    const call = (headers: Record<string, string> = local, remoteAddress = '127.0.0.1') =>
      app.inject({ method: 'POST', url: '/api/password/window', headers, payload: { password: NEW }, remoteAddress });
    const session = async (headers: Record<string, string>, remoteAddress = '127.0.0.1') =>
      (await app.inject({ method: 'GET', url: '/api/session', headers, remoteAddress })).json();

    const remote = { host: 'pc.example.org', origin: 'https://pc.example.org' };
    expect((await call(remote, '192.168.1.20')).statusCode).toBe(403);
    expect((await call({ ...local, 'x-forwarded-for': '192.168.1.20' })).statusCode).toBe(403);
    expect((await call({ ...local, origin: 'https://fremd.example.org' })).statusCode).toBe(403);
    expect(shown).toBe(0);
    expect((await session(remote, '192.168.1.20')).resetWindow).toBe(false);
    expect((await session(local)).resetWindow).toBe(true);

    expect((await call()).statusCode).toBe(202);
    expect(shown).toBe(1);
    for (let i = 0; i < 9; i++) await call();
    expect((await call()).statusCode).toBe(429);
    expect(shown).toBe(10);
    expect(getSetting(db, 'password')).toBe(stored);
  });

  it('außerhalb der Windows-App gibt es das Fenster nicht', async () => {
    const { app } = await makeApp();
    const r = await app.inject({ method: 'POST', url: '/api/password/window', headers: local });
    expect(r.statusCode).toBe(404);
    const s = (await app.inject({ method: 'GET', url: '/api/session', headers: local })).json();
    expect(s).toMatchObject({ resetWindow: false, deployment: 'local' });
  });

  it.skipIf(process.platform === 'win32')('nicht mit einem anderen Benutzer, auch nicht als root', async () => {
    const a = await makeApp();
    const uid = process.getuid?.() ?? 0;
    expect(() => checkResetAccess(a.home, uid)).not.toThrow();
    expect(() => checkResetAccess(a.home, uid + 1)).toThrow(`Bitte als Benutzer ${uid} ausführen`);
    if (uid !== 0) expect(() => checkResetAccess(a.home, 0)).toThrow('Es wurde nichts geändert.');
  });

  // root may write to any file, so this shows nothing there
  it.skipIf(process.getuid?.() === 0)('nicht ohne Schreibrecht auf die Daten', async () => {
    const a = await makeApp();
    await a.app.close();
    a.db.close();
    const file = join(a.home, 'lernpilot.db');
    chmodSync(file, 0o444);
    try {
      const r = reset(a.home, NEW);
      expect(r.status).toBe(1);
      expect(r.err).toContain('darf');
    } finally {
      chmodSync(file, 0o644);
    }
    const db = openDb(file);
    expect(verifyPassword(OLD, getSetting(db, 'password') ?? '')).toBe(true);
    db.close();
  });

  it('legt in einem falschen Ordner nichts an und lässt fremde Dateien, wie sie sind', () => {
    const empty = folder();
    expect(reset(empty, NEW)).toMatchObject({ status: 1, err: expect.stringContaining('liegen keine Daten') });
    expect(readdirSync(empty)).toEqual([]);
    const missing = join(empty, 'gibt-es-nicht');
    expect(reset(missing, NEW).status).toBe(1);
    expect(readdirSync(empty)).toEqual([]);

    const broken = folder();
    writeFileSync(
      join(broken, 'lernpilot.db'),
      'keine Datenbank, aber lang genug für den Kopf einer Datei. '.repeat(20),
    );
    const before = readFileSync(join(broken, 'lernpilot.db'));
    expect(reset(broken, NEW)).toMatchObject({ status: 1, err: expect.stringContaining('beschädigt') });
    expect(readFileSync(join(broken, 'lernpilot.db'))).toEqual(before);

    const blank = folder();
    writeFileSync(join(blank, 'lernpilot.db'), '');
    expect(reset(blank, NEW)).toMatchObject({ status: 1, err: expect.stringContaining('noch keine Daten') });
    const directory = folder();
    mkdirSync(join(directory, 'lernpilot.db'));
    expect(reset(directory, NEW).status).toBe(1);
  });

  it('fasst Daten einer neueren Version nicht an', async () => {
    const a = await makeApp();
    const { user_version: schema } = a.db.prepare('PRAGMA user_version').get() as { user_version: number };
    a.db.exec(`PRAGMA user_version = ${schema + 1}`);
    expect(() => resetPassword(a.home, NEW)).toThrow('neuer als dieses Programm');
    expect(await login(a.app, OLD)).toBe(200);
  });
});

describe('Eingabe des neuen Passworts', () => {
  it('nimmt Umlaute, Leerzeichen und Zeichen anderer Schriften unverändert', async () => {
    const a = await makeApp();
    for (const password of ['Grüße aus Köln ß', '  mit Rand  ', 'пароль-密码-🔑', '"$PATH" %TEMP% ^&']) {
      expect(reset(a.home, `${password}\r\n`).status).toBe(0);
      expect(await login(a.app, password)).toBe(200);
    }
    expect(reset(a.home, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(NEW)])).status).toBe(0);
    expect(await login(a.app, NEW)).toBe(200);
  });

  it('lehnt ab, was kein Passwort sein kann, und ändert dann nichts', async () => {
    const a = await makeApp();
    const stored = getSetting(a.db, 'password');
    for (const input of ['', 'kurz', 'zwei\nZeilen-123', Buffer.from('Gr\xfc\xdfe-latin1', 'latin1')]) {
      const r = reset(a.home, input);
      expect(r.status).toBe(1);
      expect(r.err).toMatch(/mindestens 8 Zeichen|einzelne Zeile/);
    }
    expect(getSetting(a.db, 'password')).toBe(stored);
    expect(a.db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 1 });
  });

  it('nimmt kein Passwort im Aufruf an und gibt es nirgends aus', async () => {
    const a = await makeApp();
    const stored = getSetting(a.db, 'password');
    for (const args of [[NEW], ['--passwort', NEW], [`--passwort=${NEW}`], ['--stdin', NEW]]) {
      const r = reset(a.home, '', args);
      expect(r).toMatchObject({ status: 1, err: expect.stringContaining('nicht in den Aufruf') });
      expect(r.out + r.err).not.toContain(NEW);
    }
    expect(reset(a.home, '', [])).toMatchObject({ status: 1, err: expect.stringContaining('docker exec -it') });
    expect(getSetting(a.db, 'password')).toBe(stored);

    const r = reset(a.home, NEW);
    expect(r.out + r.err).not.toContain(NEW);
    const inFiles = readdirSync(a.home, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .filter((f) => readFileSync(join(f.parentPath, f.name)).includes(NEW));
    expect(inFiles).toEqual([]);
  });
});

describe.skipIf(!linuxTerminal)('Verdeckte Eingabe im Terminal', () => {
  /** The program in a real terminal, with everything it shows. */
  function terminal(home: string) {
    const child: ChildProcess = spawn('script', ['-qec', `"${process.execPath}" "${SCRIPT}"`, '/dev/null'], {
      env: env(home),
    });
    let shown = '';
    child.stdout?.on('data', (d) => {
      shown += d;
    });
    const status = new Promise<number | null>((resolve) => child.once('close', resolve));
    let from = 0;
    /** waits for a prompt after the last one, then types */
    const type = async (prompt: string, keys: string) => {
      for (let i = 0; i < 400 && !shown.includes(prompt, from); i++) await new Promise((r) => setTimeout(r, 20));
      const at = shown.indexOf(prompt, from);
      if (at < 0) throw new Error(`"${prompt}" erscheint nicht:\n${shown}`);
      from = at + prompt.length;
      child.stdin?.write(keys);
    };
    return { type, status, shown: () => shown };
  }

  it('fragt nach, bis beide Eingaben gleich sind, und zeigt keine davon', async () => {
    const a = await makeApp();
    const t = terminal(a.home);
    await t.type('unsichtbar): ', 'kurz\r');
    await t.type('unsichtbar): ', 'erstes-Passwort\r');
    await t.type('Passwort wiederholen: ', 'zweites-Passwort\r');
    // a typing mistake, taken back with the backspace key
    await t.type('unsichtbar): ', `${NEW}xy\x7f\x7f\r`);
    await t.type('Passwort wiederholen: ', `${NEW}\r`);
    expect(await t.status).toBe(0);
    expect(t.shown()).toContain('mindestens 8 Zeichen');
    expect(t.shown()).toContain('stimmen nicht überein');
    expect(t.shown()).toContain('Passwort geändert.');
    for (const secret of [NEW, 'erstes-Passwort', 'zweites-Passwort', 'kurz']) expect(t.shown()).not.toContain(secret);
    expect(await login(a.app, NEW)).toBe(200);
  }, 20_000);

  it.each([
    ['Strg+C', '\x03'],
    ['Strg+D', '\x04'],
  ])(
    'bricht mit %s ab, ohne etwas zu ändern',
    async (_name, key) => {
      const a = await makeApp();
      const stored = getSetting(a.db, 'password');
      const t = terminal(a.home);
      await t.type('unsichtbar): ', `${NEW}\r`);
      await t.type('Passwort wiederholen: ', key);
      expect(await t.status).toBe(1);
      expect(t.shown()).toContain('Abgebrochen. Es wurde nichts geändert.');
      expect(getSetting(a.db, 'password')).toBe(stored);
    },
    20_000,
  );
});
