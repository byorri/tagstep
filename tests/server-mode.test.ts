// Self-hosted server (Docker, ADR 0008): configuration from the environment, first setup with a one-time code from
// the server's log, and a lock in the data folder that other containers on the same volume see too.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { openDb } from '../server/db.ts';
import { acquireLock, releaseLock, runningServer } from '../server/instance.ts';
import { newSetupCode, SETUP_CODE_FILE, SETUP_PAGE_FILE } from '../server/setupCode.ts';

const home = () => mkdtempSync(join(tmpdir(), 'lernpilot-server-'));
afterEach(() => vi.unstubAllEnvs());

describe('Konfiguration aus der Umgebung', () => {
  it('Adresse, erlaubte Hostnamen, Sicherungsziele und Betriebsart', () => {
    const h = home();
    vi.stubEnv('LERNPILOT_HOST', '0.0.0.0');
    vi.stubEnv('LERNPILOT_ALLOWED_HOSTS', 'notizen.example.org, 192.168.1.20 ,');
    vi.stubEnv('LERNPILOT_BACKUP_TARGETS', '/sicherung/nas;/sicherung/usb');
    vi.stubEnv('LERNPILOT_DEPLOYMENT', 'docker');
    const cfg = loadConfig(h);
    expect(cfg.host).toBe('0.0.0.0');
    expect(cfg.allowedHosts).toEqual(['notizen.example.org', '192.168.1.20']);
    expect(cfg.backupTargets).toEqual(['/sicherung/nas', '/sicherung/usb']);
    expect(cfg.targetsFromEnv).toBe(true);
    expect(cfg.deployment).toBe('docker');
  });
  it('ohne Umgebung wie bisher', () => {
    const cfg = loadConfig(home());
    expect(cfg.host).toBe('127.0.0.1');
    expect(cfg.targetsFromEnv).toBe(false);
    expect(cfg.deployment).toBe('local');
  });
  it('eine unbekannte Betriebsart startet nicht', () => {
    vi.stubEnv('LERNPILOT_DEPLOYMENT', 'cloud');
    expect(() => loadConfig(home())).toThrow(/LERNPILOT_DEPLOYMENT/);
  });
});

describe('Ersteinrichtung mit Einrichtungscode', () => {
  const remote = { host: 'notizen.example.org', origin: 'https://notizen.example.org' };
  const make = async () => {
    const h = home();
    const db = openDb(join(h, 'lernpilot.db'));
    const code = newSetupCode(h);
    const cfg = loadConfig(h, { backupTargets: [], allowedHosts: ['notizen.example.org'] });
    const app = await buildApp(db, cfg, { webRoot: join(h, 'no-web'), setupCode: code });
    return { h, app, code };
  };
  const setup = (app: Awaited<ReturnType<typeof make>>['app'], payload: object, ip = '172.18.0.1') =>
    app.inject({ method: 'POST', url: '/api/setup', headers: remote, payload, remoteAddress: ip });

  it('der Code steht im Datenordner, ist lang genug und wird beim Neustart neu erzeugt', () => {
    const h = home();
    const a = newSetupCode(h);
    expect(a).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(readFileSync(join(h, SETUP_CODE_FILE), 'utf8')).toContain(a);
    expect(newSetupCode(h)).not.toBe(a);
  });
  it('von außen nur mit dem richtigen Code, danach ist der Code weg', async () => {
    const { h, app, code } = await make();
    const s = await app.inject({ method: 'GET', url: '/api/session', headers: remote, remoteAddress: '172.18.0.1' });
    expect(s.json()).toMatchObject({ setupNeeded: true, setupWithCode: true });
    expect((await setup(app, { password: 'geheim-123' })).statusCode).toBe(403);
    expect((await setup(app, { password: 'geheim-123', code: 'AAAA-AAAA-AAAA' })).statusCode).toBe(403);
    const ok = await setup(app, { password: 'geheim-123', code: code.toLowerCase().replaceAll('-', ' ') });
    expect(ok.statusCode).toBe(200);
    expect(String(ok.headers['set-cookie'])).toContain('lp_session=');
    expect(existsSync(join(h, SETUP_CODE_FILE))).toBe(false);
    expect((await setup(app, { password: 'anderes-123', code })).statusCode).toBe(409);
  });
  it('falsche Codes sperren den Besitzer nicht aus, weder hier noch bei der Anmeldung danach', async () => {
    const { app, code } = await make();
    for (let i = 0; i < 12; i++)
      expect((await setup(app, { password: 'geheim-123', code: `ZZZZ-ZZZZ-ZZ${i}Z` })).statusCode).toBe(403);
    expect((await setup(app, { password: 'geheim-123', code })).statusCode).toBe(200);
    const login = { method: 'POST', url: '/api/login', headers: remote, remoteAddress: '172.18.0.1' } as const;
    expect((await app.inject({ ...login, payload: { password: 'geheim-123' } })).statusCode).toBe(200);
  });
  it('auch am PC selbst nur mit Code: localhost erreicht jedes Konto und jede Portweiterleitung', async () => {
    const { app, code } = await make();
    const local = (payload: object) =>
      app.inject({
        method: 'POST',
        url: '/api/setup',
        headers: { host: 'localhost:8460', origin: 'http://localhost:8460' },
        payload,
      });
    expect((await local({ password: 'geheim-123' })).statusCode).toBe(403);
    expect((await local({ password: 'geheim-123', code })).statusCode).toBe(200);
  });
  // the running server itself, because which start creates a code is decided in main.ts
  it.each([
    ['Windows-App', { LERNPILOT_DEPLOYMENT: 'windows', LERNPILOT_CONTROL: 'x'.repeat(32) }, 'LERNPILOT_READY'],
    ['Installation aus dem Quellcode', {}, 'einrichtungscode.txt'],
  ])('%s: verlangt den Code und nennt ihn nur dort, wo er gebraucht wird', async (_, env, last) => {
    const h = home();
    const child = spawn(process.execPath, ['server/main.ts'], {
      env: { ...process.env, LERNPILOT_HOME: h, LERNPILOT_PORT: 'auto', ...env },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    try {
      let output = '';
      await new Promise<void>((resolve) =>
        child.stdout.on('data', (d) => {
          output += d;
          if (output.includes(last)) resolve();
        }),
      );
      const url = `http://localhost:${JSON.parse(readFileSync(join(h, 'config.json'), 'utf8')).port}`;
      const code = /[A-Z2-9]{4}(-[A-Z2-9]{4}){2}/.exec(readFileSync(join(h, SETUP_CODE_FILE), 'utf8'))?.[0] ?? '';
      // the starter logs the output, so there the page brings the code
      const page = existsSync(join(h, SETUP_PAGE_FILE)) ? readFileSync(join(h, SETUP_PAGE_FILE), 'utf8') : '';
      expect([output.includes(code), page.includes(`${url}/#einrichtung=${code}"`)]).toEqual(
        last === 'LERNPILOT_READY' ? [false, true] : [true, false],
      );
      const set = async (body: object) =>
        (
          await fetch(`${url}/api/setup`, {
            method: 'POST',
            headers: { Origin: url, 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'geheim-123', ...body }),
          })
        ).status;
      expect(await set({})).toBe(403);
      expect(await set({ code })).toBe(200);
      expect(readdirSync(h).filter((f) => f.startsWith('einrichtung'))).toEqual([]);
    } finally {
      child.kill();
    }
  });
  it('ein Server ohne Code lässt keine Einrichtung zu', async () => {
    const h = home();
    const app = await buildApp(openDb(join(h, 'lernpilot.db')), loadConfig(h), { webRoot: join(h, 'no-web') });
    const headers = { host: 'localhost:8460', origin: 'http://localhost:8460' };
    const payload = { password: 'geheim-123', code: '' };
    expect((await app.inject({ method: 'POST', url: '/api/setup', headers, payload })).statusCode).toBe(403);
  });
});

describe('Sperre im Datenordner (Linux, Container)', () => {
  it('ein Datenordner, den es noch nicht gibt (Wiederherstellen auf einem neuen Rechner): kein Server, kein Fehler', () => {
    expect(runningServer(join(home(), 'neu'), { fileLock: true })).toBeNull();
  });
  it('ein laufender Server mit alter Sperre (nur server.lock) zählt auch', async () => {
    const h = home();
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'server/main.ts'], { stdio: 'ignore' });
    writeFileSync(join(h, 'server.lock'), JSON.stringify({ pid: child.pid, started: null }));
    try {
      expect(runningServer(h, { fileLock: true })).toBe(child.pid);
      expect(await acquireLock(h, { fileLock: true })).toBe(child.pid);
    } finally {
      child.kill();
    }
  }, 30_000);
  it('ein zweiter Prozess bekommt sie nicht, nach dessen Ende schon', async () => {
    const h = home();
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const m = await import(${JSON.stringify(new URL('../server/instance.ts', import.meta.url).href)});
         const r = await m.acquireLock(${JSON.stringify(h)}, { fileLock: true });
         console.log('LOCK ' + r); setInterval(() => {}, 1000);`,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    await new Promise<void>((resolve) => child.stdout.on('data', (d) => String(d).includes('LOCK') && resolve()));
    expect(await acquireLock(h, { fileLock: true })).toBe(child.pid);
    expect(runningServer(h, { fileLock: true })).toBe(child.pid);
    child.kill();
    await new Promise((r) => child.once('exit', r));
    expect(runningServer(h, { fileLock: true })).toBeNull();
    expect(await acquireLock(h, { fileLock: true })).toBeNull();
    expect(runningServer(h, { fileLock: true })).toBe(process.pid);
    releaseLock(h);
    expect(runningServer(h, { fileLock: true })).toBeNull();
  }, 30_000);
});
