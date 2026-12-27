// The start with Windows (ADR 0019): the server hands the question to the starter and keeps nothing of its own.
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../server/app.ts';
import { type Autostart, windowsAutostart } from '../server/autostart.ts';
import { loadConfig } from '../server/config.ts';
import { openDb } from '../server/db.ts';
import { newSetupCode } from '../server/setupCode.ts';
import { makeApp, ORIGIN } from './helpers.ts';

const folder = () => mkdtempSync(join(tmpdir(), 'lernpilot-autostart-'));
const local = { host: 'localhost:8430', origin: ORIGIN };

/** The Windows app with a stand-in for the starter, and a signed-in browser. */
async function windowsApp(autostart: Autostart) {
  const home = folder();
  const db = openDb(join(home, 'lernpilot.db'));
  const setupCode = newSetupCode(home);
  const cfg = { ...loadConfig(home, { backupTargets: [] }), deployment: 'windows' as const };
  const app = await buildApp(db, cfg, { webRoot: join(home, 'no-web'), setupCode, autostart });
  const signedIn = await app.inject({
    method: 'POST',
    url: '/api/setup',
    headers: local,
    payload: { password: 'geheim-123', code: setupCode },
  });
  const h = { ...local, cookie: String(signedIn.headers['set-cookie']).split(';')[0] };
  const get = (headers: Record<string, string> = h) => app.inject({ method: 'GET', url: '/api/autostart', headers });
  const put = (payload: object, headers: Record<string, string> = h) =>
    app.inject({ method: 'PUT', url: '/api/autostart', headers, payload });
  return { get, put, h };
}

describe('Autostart in den Einstellungen', () => {
  it('zeigt, was Windows meldet, auch nach einer Änderung', async () => {
    let shortcut = false;
    let offInWindows = false;
    const { get, put } = await windowsApp(async (on) => {
      if (on !== undefined) shortcut = on;
      return !shortcut ? 'aus' : offInWindows ? 'gesperrt' : 'ein';
    });
    expect((await get()).json()).toEqual({ state: 'aus', canChange: true });
    expect((await put({ on: true })).json()).toEqual({ state: 'ein', canChange: true });
    // turned off in the settings of Windows: the server says so without being told
    offInWindows = true;
    expect((await get()).json().state).toBe('gesperrt');
    expect((await put({ on: false })).json().state).toBe('aus');
    // switching it on here does not overrule Windows
    expect((await put({ on: true })).json().state).toBe('gesperrt');
  });

  it('ändern lässt er sich nur angemeldet und direkt am PC', async () => {
    const asked: (boolean | undefined)[] = [];
    const { get, put, h } = await windowsApp(async (on) => {
      asked.push(on);
      return 'aus';
    });
    const { cookie: _, ...signedOut } = h;
    expect((await get(signedOut)).statusCode).toBe(401);
    expect((await put({ on: true }, signedOut)).statusCode).toBe(401);
    const phone = { ...h, 'x-forwarded-for': '100.64.0.2' };
    expect((await put({ on: true }, phone)).statusCode).toBe(403);
    expect((await put({ on: true }, { ...h, origin: 'https://fremd.example' })).statusCode).toBe(403);
    for (const wrong of [{}, { on: 'true' }, { on: 1 }]) expect((await put(wrong)).statusCode).toBe(400);
    expect(asked).toEqual([]);
    expect((await get(phone)).json()).toEqual({ state: 'aus', canChange: false });
  });

  it('nennt den Grund, wenn Windows die Änderung ablehnt', async () => {
    const { put } = await windowsApp(async () => {
      throw new Error('Der Zugriff auf den Pfad wurde verweigert.');
    });
    const r = await put({ on: true });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe('Der Autostart ließ sich nicht ändern: Der Zugriff auf den Pfad wurde verweigert.');
  });

  it('gibt es nur in der Windows-App', async () => {
    const { app, h } = await makeApp();
    expect((await app.inject({ method: 'GET', url: '/api/autostart', headers: h })).statusCode).toBe(404);
  });
});

describe.skipIf(process.platform === 'win32')('Frage an den Starter', () => {
  const starter = (script: string) => {
    const file = join(folder(), 'starter');
    writeFileSync(file, `#!/bin/sh\n${script}\n`);
    chmodSync(file, 0o755);
    return file;
  };

  it('fragt, schaltet ein und aus mit je einem festen Wort', async () => {
    const file = starter('echo "$@" >> "$0.log"; [ "$1" = --autostart-ein ] && echo ein || echo aus');
    const autostart = windowsAutostart(file);
    expect([await autostart(), await autostart(true), await autostart(false)]).toEqual(['aus', 'ein', 'aus']);
    expect(readFileSync(`${file}.log`, 'utf8')).toBe('--autostart\n--autostart-ein\n--autostart-aus\n');
  });

  it('glaubt nur einer klaren Antwort', async () => {
    await expect(windowsAutostart(starter('echo Zugriff verweigert; exit 1'))()).rejects.toThrow('Zugriff verweigert');
    await expect(windowsAutostart(starter('echo ein; exit 1'))(true)).rejects.toThrow();
    await expect(windowsAutostart(starter('echo vielleicht'))()).rejects.toThrow('vielleicht');
    await expect(windowsAutostart(join(folder(), 'fehlt'))()).rejects.toThrow('antwortet nicht');
  });
});
