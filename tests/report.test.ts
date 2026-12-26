// The bug report is a fixed list. Everything personal in this installation carries the marker word: notes, titles, topics,
// search words, folders, passwords, error messages. It must not show up in what the server gives or in the report.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runBackups } from '../server/backup.ts';
import { ERROR_FILE } from '../server/errorLog.ts';
import { DOC_FORMAT } from '../shared/document.ts';
import { displayErrors, noteDisplayError } from '../web/src/lib/displayErrors.ts';
import { type BrowserFacts, browserName, reportText, type ServerFacts } from '../web/src/lib/report.ts';
import { heading, makeApp, para } from './helpers.ts';

const MARK = 'Geheimwort';
const NOW = Date.parse('2027-01-14T09:43:00Z');
const browser: BrowserFacts = {
  name: 'Edge 159, Windows',
  width: 1280,
  height: 800,
  dark: false,
  https: false,
  unsent: 1,
  errors: [],
};
const all = { programm: true, browser: true, umfang: true, sicherung: true, fehler: true };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function poisoned() {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const home = mkdtempSync(join(tmpdir(), `lernpilot-${MARK}-`));
  const target = join(home, `Stick ${MARK}`);
  mkdirSync(target);
  const made = await makeApp({ home, password: `${MARK}-123`, backupTargets: [target] });
  const { app, db, h } = made;
  const payload = {
    baseRevision: 0,
    doc: [heading('t', `${MARK} #${MARK}`), para('a', `${MARK} mit C:\\Users\\${MARK}`)],
    meta: { modul: MARK },
    format: DOC_FORMAT,
  };
  await app.inject({ method: 'PUT', url: '/api/days/2026-12-14', headers: h, payload });
  await app.inject({ url: `/api/search?q=${MARK}`, headers: h });
  await runBackups(db, home, [target], { force: true, retryDelayMs: 0 });
  return { ...made, home, target };
}

describe('Fehlerbericht', () => {
  it('der Server gibt nur die feste Liste heraus, auch nach Fehlern und mit verfälschtem Protokoll', async () => {
    const { app, db, h, home, target } = await poisoned();
    writeFileSync(
      join(home, ERROR_FILE),
      JSON.stringify([
        { at: '2027-01-14T09:41:00.000Z', area: 'Server', kind: `Nicht ${MARK}`, count: 1 },
        {
          at: '2027-01-14T09:41:00.000Z',
          area: 'Server',
          kind: 'TypeError',
          place: `C:\\${MARK}\\x.ts:1`,
          route: `GET /api/days/x?q=${MARK} y`,
          message: MARK,
          count: 1,
        },
      ]),
    );
    // the target breaks (a file where its folder was), and a request fails inside the server
    rmSync(target, { recursive: true });
    writeFileSync(target, MARK);
    await runBackups(db, home, [target], { force: true, retryDelayMs: 0 });
    db.exec('DROP TABLE blocks');
    const failed = await app.inject({ url: `/api/search?q=${MARK}`, headers: h });
    expect(failed.statusCode).toBe(500);

    const r = await app.inject({ url: '/api/report', headers: h });
    expect(r.statusCode).toBe(200);
    const facts = r.json() as ServerFacts;
    expect(Object.keys(facts).sort()).toEqual(['backup', 'errors', 'program', 'scope']);
    expect(Object.keys(facts.program).sort()).toEqual(['deployment', 'node', 'os', 'version']);
    expect(Object.keys(facts.scope).sort()).toEqual(['days', 'dbBytes', 'images']);
    expect(facts.scope.days).toBe(1);
    expect(facts.backup).toEqual({
      local: { at: expect.any(String), ok: true, lastOk: expect.any(String) },
      targets: 1,
      failed: 1,
      lastOk: expect.any(String),
    });
    expect(facts.errors.map((e) => e.kind)).toEqual(['TypeError', 'ENOTDIR', 'ERR_SQLITE_ERROR']);
    expect(facts.errors[0]).toEqual({ at: '2027-01-14T09:41:00.000Z', area: 'Server', kind: 'TypeError', count: 1 });

    const text = reportText({ happened: '', parts: all, server: facts, browser, now: NOW });
    expect(text).toContain('\n1 Tag, 0 Bilder, Datenbank 1 MB\n');
    for (const out of [r.body, text]) {
      expect(out).not.toContain(MARK);
      expect(out).not.toContain('2026-12-14');
      expect(out.toLowerCase()).not.toContain(hostname().toLowerCase());
      expect(out.toLowerCase()).not.toContain(userInfo().username.toLowerCase());
      expect(out).not.toMatch(/[A-Z]:\\|\d+\.\d+\.\d+\.\d+/);
    }
  });

  it('nur nach dem Anmelden', async () => {
    const { app, h } = await makeApp();
    expect((await app.inject({ url: '/api/report', headers: { host: h.host } })).statusCode).toBe(401);
  });

  it('höchstens 30 Abrufe je Minute und Gerät; Speichern und andere Geräte bleiben unberührt', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { app, h } = await makeApp();
    const report = async (remoteAddress: string) =>
      (await app.inject({ url: '/api/report', headers: h, remoteAddress })).statusCode;
    const flood = await Promise.all(Array.from({ length: 100 }, () => report('192.168.1.20')));
    expect(flood.filter((s) => s === 200)).toHaveLength(30);
    expect(flood.filter((s) => s === 429)).toHaveLength(70);
    expect(await report('127.0.0.1')).toBe(200);
    const payload = { baseRevision: 0, doc: [para('a', 'Text')], meta: {}, format: DOC_FORMAT };
    const save = { method: 'PUT', url: '/api/days/2026-12-14', headers: h, remoteAddress: '192.168.1.20' } as const;
    expect((await app.inject({ ...save, payload })).statusCode).toBe(200);
    // refused calls do not count, so asking on does not keep the door shut
    vi.setSystemTime(Date.now() + 60_000);
    expect(await report('192.168.1.20')).toBe(200);
  });

  it('Fehler der Oberfläche: Art und Stelle, nie die Meldung', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => kept.set(k, v),
    });
    vi.stubGlobal('location', { origin: 'https://pc.example.ts.net:8443' });
    const e = new TypeError(`${MARK} at https://pc.example.ts.net:8443/assets/${MARK}.js:1:1`);
    e.stack = `TypeError: ${e.message}\n    at ${MARK} (https://pc.example.ts.net:8443/assets/index-Bh.js:9:107)`;
    noteDisplayError(e);
    noteDisplayError(e);
    noteDisplayError(Object.assign(new Error(MARK), { name: `Dein ${MARK}`, stack: undefined }));
    noteDisplayError(MARK);
    expect(displayErrors()).toMatchObject([
      { area: 'Anzeige', kind: 'TypeError', place: 'index-Bh.js:9:107', count: 2 },
      { area: 'Anzeige', kind: 'Error', count: 1 },
    ]);
    expect([...kept.values()].join()).not.toMatch(/Geheimwort|example/);
  });

  it('zeigt genau das Gewählte, die eigenen Worte wörtlich', () => {
    const server: ServerFacts = {
      program: { version: '0.7.0-beta.6', deployment: 'windows', os: 'Windows 11 Pro (10.0.26100)', node: '24.24.0' },
      scope: { days: 84, images: 212, dbBytes: 38 * 1024 * 1024 },
      backup: {
        local: { at: '2027-01-14T09:00:00Z', ok: true, lastOk: '2027-01-14T09:00:00Z' },
        targets: 1,
        failed: 1,
        lastOk: '2027-01-12T15:00:00Z',
      },
      errors: [
        { at: '2027-01-14T09:00:00Z', area: 'Sicherung', kind: 'ENOENT', place: 'server/backup.ts:211', count: 3 },
      ],
    };
    const errors = [
      { at: '2027-01-14T09:41:00Z', area: 'Anzeige' as const, kind: 'TypeError', place: 'index.js:1:48', count: 1 },
    ];
    const input = { happened: ' Seite leer. ', parts: all, server, browser: { ...browser, errors }, now: NOW };
    const text = reportText(input);
    expect(text).toMatch(
      /^Tagstep-Fehlerbericht\nErstellt: 14\.01\.2027, \d\d:43 Uhr\n\nWAS PASSIERT IST\nSeite leer\.\n\n/,
    );
    expect(text).toContain('PROGRAMM\nTagstep 0.7.0-beta.6, Windows-App\nWindows 11 Pro (10.0.26100), Node.js 24.24.0');
    expect(text).toContain('BROWSER\nEdge 159, Windows, Fenster 1280 × 800, helles Design\nHTTPS: nein');
    expect(text).toContain('UMFANG\n84 Tage, 212 Bilder, Datenbank 38 MB\nUngesendete Änderungen: 1');
    expect(text).toMatch(
      /SICHERUNG\nAuf diesem Server: 14\.01\.2027, \d\d:00 Uhr, gelungen\nWeitere Ziele: 1, davon fehlgeschlagen: 1\nLetzter Erfolg dort: 12\.01\.2027, \d\d:00 Uhr/,
    );
    expect(text).toMatch(
      /TECHNISCHE FEHLER \(2\)\n14\.01\. \d\d:41 {2}Anzeige {4}TypeError {2}index\.js:1:48\n14\.01\. \d\d:00 {2}Sicherung {2}ENOENT {2}server\/backup\.ts:211 {2}\(3-mal\)$/,
    );

    const less = reportText({ ...input, happened: '', parts: { ...all, umfang: false, fehler: false } });
    expect(less).not.toMatch(/WAS PASSIERT IST|UMFANG|FEHLER \(|84 Tage/);
    expect(less).toContain('SICHERUNG');
  });

  it('entsteht auch ohne Server', () => {
    const text = reportText({ happened: '', parts: all, server: null, browser, now: NOW });
    expect(text).toContain('PROGRAMM\nDie Angaben des Servers ließen sich nicht abrufen.');
    expect(text).toContain('Ungesendete Änderungen: 1');
    expect(text).toContain('TECHNISCHE FEHLER (0)');
  });

  it('nennt den Browser aus einer festen Liste, nie die ganze Kennung', () => {
    const chrome = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36`;
    expect(browserName(chrome)).toBe('Chrome 159, Windows');
    expect(browserName(`${chrome} Edg/159.0.0.0 ${MARK}`)).toBe('Edge 159, Windows');
    expect(
      browserName(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1',
      ),
    ).toBe('Safari 19, iPhone');
    expect(browserName(MARK)).toBe('unbekannt');
  });
});
