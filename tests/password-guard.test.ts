// Guessing the password (ADR 0022): held back however often the sender changes its address, and never at the expense of
// a device that has signed in before.
import { existsSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetPassword } from '../server/passwordReset.ts';
import { makeApp, ORIGIN } from './helpers.ts';

const PASSWORD = 'geheim-123';
const LOCAL = { host: 'localhost:8430', origin: ORIGIN };
type App = Awaited<ReturnType<typeof makeApp>>;
type Response = Awaited<ReturnType<App['app']['inject']>>;

/** The cookies of a browser, kept between requests. */
function browser(a: App, start = '') {
  const jar = new Map(
    start
      .split('; ')
      .filter(Boolean)
      .map((c) => c.split('=', 2) as [string, string]),
  );
  const call = async (method: 'GET' | 'POST', url: string, payload?: object, remoteAddress = '127.0.0.1') => {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    const r = await a.app.inject({ method, url, headers: { ...LOCAL, cookie }, payload, remoteAddress });
    for (const c of r.cookies) {
      if (c.value) jar.set(c.name, c.value);
      else jar.delete(c.name);
    }
    return r;
  };
  return {
    jar,
    call,
    login: async (password: string, code?: string) => (await call('POST', '/api/login', { password, code })).statusCode,
  };
}

/** Someone without the password who sends every request from another address, until nothing gets through any more. */
async function attack(a: App, address = (i: number) => `127.0.${i >> 8}.${i & 255}`) {
  const answers: number[] = [];
  for (let i = 2; i < 42; i++) {
    const payload = { password: `geraten-${i}` };
    const headers = { ...LOCAL, 'x-forwarded-for': `10.0.0.${i}` };
    const r = await a.app.inject({
      method: 'POST',
      url: '/api/login',
      headers,
      payload,
      remoteAddress: address(i),
    });
    answers.push(r.statusCode);
  }
  return answers;
}
const TEN_THEN_BLOCKED = [...Array(10).fill(401), ...Array(30).fill(429)];

const codeIn = (home: string) => {
  const file = join(home, 'anmeldecode.txt');
  return existsSync(file) ? /[A-Z2-9]{4}(-[A-Z2-9]{4}){2}/.exec(readFileSync(file, 'utf8'))?.[0] : undefined;
};

afterEach(() => vi.useRealTimers());

describe('Passwort raten mit wechselnder Absenderadresse', () => {
  it.each([
    ['dieser PC, 127.0.0.0/8', undefined],
    ['dieser PC über IPv4 in IPv6', (i: number) => `::ffff:127.0.0.${i}`],
    ['ein Gerät mit IPv6 in einem Netz', (i: number) => `2001:db8:1:2::${i.toString(16)}`],
    ['IPv6 aus vielen Netzen', (i: number) => `2001:db8:${i.toString(16)}::1`],
    ['viele Geräte im Heimnetz', (i: number) => `192.168.1.${i}`],
  ])('höchstens zehn Versuche zusammen: %s', async (_name, address) => {
    const a = await makeApp();
    expect(await attack(a, address)).toEqual(TEN_THEN_BLOCKED);
    // the right password is not looked at either, or it could still be found
    expect(await browser(a).login(PASSWORD)).toBe(429);
  });

  it('auch bei gleichzeitigen Anfragen über echte Verbindungen', async () => {
    const a = await makeApp();
    await a.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = a.app.server.address() as AddressInfo;
    const guess = (i: number) =>
      new Promise<number>((resolve, reject) => {
        const body = JSON.stringify({ password: `geraten-${i}` });
        const headers = { ...LOCAL, 'content-type': 'application/json', 'content-length': body.length };
        // only Linux and Windows accept every address of 127.0.0.0/8 without setting it up first
        const localAddress = process.platform === 'darwin' ? undefined : `127.0.0.${i + 2}`;
        const req = request({ port, host: '127.0.0.1', path: '/api/login', method: 'POST', headers, localAddress });
        req.on('response', (r) => {
          r.resume();
          resolve(r.statusCode ?? 0);
        });
        req.on('error', reject);
        req.end(body);
      });
    const answers = await Promise.all(Array.from({ length: 100 }, (_, i) => guess(i)));
    expect(answers.filter((s) => s === 401)).toHaveLength(10);
    expect(answers.filter((s) => s === 429)).toHaveLength(90);
    await a.app.close();
  });

  it('nach 15 Minuten gibt es wieder zehn', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const a = await makeApp();
    expect(await attack(a)).toEqual(TEN_THEN_BLOCKED);
    vi.setSystemTime(Date.now() + 14 * 60_000);
    expect(await browser(a).login(PASSWORD)).toBe(429);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    expect(await attack(a)).toEqual(TEN_THEN_BLOCKED);
  });
});

describe('Der Besitzer während eines Angriffs', () => {
  it('meldet sich an einem bekannten Gerät an, ändert das Passwort und bestätigt eine Wiederherstellung', async () => {
    const a = await makeApp();
    const owner = browser(a);
    expect(await owner.login(PASSWORD)).toBe(200);
    expect((await owner.call('POST', '/api/logout')).statusCode).toBe(200);
    expect(await attack(a)).toEqual(TEN_THEN_BLOCKED);

    expect(await owner.login('vertippt')).toBe(401);
    expect(await owner.login(PASSWORD)).toBe(200);
    // the password is right, only there is nothing to undo
    expect((await owner.call('POST', '/api/restore/undo', { password: PASSWORD })).statusCode).toBe(422);
    const change = { current: PASSWORD, next: 'neues-Passwort' };
    expect((await owner.call('POST', '/api/password', change)).statusCode).toBe(200);

    // the new password signed everyone out, and the attack goes on
    expect(await attack(a)).toEqual(TEN_THEN_BLOCKED);
    expect(await owner.login('neues-Passwort')).toBe(200);
  });

  it('auch an einem Gerät, das vor dem Update angemeldet war', async () => {
    const a = await makeApp();
    const session = a.h.cookie; // as from 0.7.0-beta.8: the session alone
    expect(session).toMatch(/^lp_session=[\w-]+$/);
    await attack(a);
    const owner = browser(a, session);
    const guess = { current: 'vertippt', next: 'neues-Passwort' };
    expect((await owner.call('POST', '/api/password', guess)).statusCode).toBe(401); // a count of its own at once
    expect((await owner.call('GET', '/api/session')).json().authenticated).toBe(true); // the app asks this first
    await owner.call('POST', '/api/logout');
    expect(await owner.login(PASSWORD)).toBe(200);
  });

  it('kommt an einem neuen Gerät mit dem Anmeldecode aus dem Datenordner hinein', async () => {
    const a = await makeApp();
    const owner = browser(a);
    expect(codeIn(a.home)).toBeUndefined();
    await attack(a);
    const code = codeIn(a.home) ?? '';
    expect(code).toHaveLength(14);

    const refused = await owner.call('POST', '/api/login', { password: PASSWORD });
    expect(refused.json().error).toBe('Zu viele Fehlversuche. Bitte 15 Minuten warten.');
    const wrong = await owner.call('POST', '/api/login', { password: PASSWORD, code: 'AAAA-BBBB-CCCC' });
    expect(wrong.statusCode).toBe(429);
    expect(wrong.json().error).toBe('Der Anmeldecode stimmt nicht oder gilt nicht mehr.');
    // it stands in for the waiting time, not for the password
    expect(await owner.login('vertippt', code)).toBe(401);
    expect(await owner.login(PASSWORD, code.toLowerCase().replaceAll('-', ''))).toBe(200);
    // from now on this device is known, and a second one gets in with the same code
    await owner.call('POST', '/api/logout');
    expect(await owner.login(PASSWORD)).toBe(200);
    expect(await browser(a).login(PASSWORD, code)).toBe(200);
  });

  it('auch nach dem Zurücksetzen am Rechner, das alle Geräte abmeldet', async () => {
    const a = await makeApp();
    const owner = browser(a, a.h.cookie);
    await owner.call('GET', '/api/session');
    resetPassword(a.home, 'neues-Passwort');
    await attack(a);
    expect(await owner.login('neues-Passwort')).toBe(429);
    expect(await owner.login('neues-Passwort', codeIn(a.home))).toBe(200);
  });

  it('in der Windows-App bringt die Seite des Starters den Code mit', async () => {
    const a = await makeApp({ deployment: 'windows' });
    const page = join(a.home, 'einrichtung.html');
    expect(existsSync(page)).toBe(false);
    await attack(a);
    expect(readFileSync(page, 'utf8')).toContain(`http://localhost:${a.cfg.port}/#einrichtung=${codeIn(a.home)}`);
    await a.app.close();
    expect(existsSync(page)).toBe(false);
    expect(codeIn(a.home)).toBeUndefined();
  });

  it('der Anmeldecode verschwindet 15 Minuten nach dem letzten abgewiesenen Versuch', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const a = await makeApp();
    await attack(a);
    const code = codeIn(a.home);
    vi.advanceTimersByTime(14 * 60_000);
    expect(await browser(a).login(PASSWORD)).toBe(429); // the attack goes on, so does the code
    vi.advanceTimersByTime(14 * 60_000);
    expect(codeIn(a.home)).toBe(code);
    vi.advanceTimersByTime(2 * 60_000);
    expect(codeIn(a.home)).toBeUndefined();
    await attack(a);
    expect(codeIn(a.home)).not.toBe(code);
  });
});

describe('Ein bekanntes Gerät', () => {
  it('hat selbst nur zehn Versuche und hält die anderen nicht auf', async () => {
    const a = await makeApp();
    const known = browser(a);
    expect(await known.login(PASSWORD)).toBe(200);
    for (let i = 0; i < 10; i++) expect(await known.login('vertippt')).toBe(401);
    expect(await known.login(PASSWORD)).toBe(429);
    expect(await browser(a).login(PASSWORD)).toBe(200);
  });

  it('das Cookie allein öffnet nichts', async () => {
    const a = await makeApp();
    const known = browser(a);
    await known.login(PASSWORD);
    known.jar.delete('lp_session');
    expect(known.jar.has('lp_device')).toBe(true);
    expect((await known.call('GET', '/api/session')).json().authenticated).toBe(false);
    expect((await known.call('GET', '/api/status')).statusCode).toBe(401);
  });

  it('erfundene, veränderte und fremde Cookies zählen zu den unbekannten', async () => {
    const a = await makeApp();
    const known = browser(a);
    await known.login(PASSWORD);
    const mine = known.jar.get('lp_device') ?? '';
    const b = await makeApp();
    const other = browser(b);
    await other.login(PASSWORD);
    await attack(a);
    const forged = ['x', '.', 'x.y', `${'0'.repeat(32)}.${mine.split('.')[1]}`, mine.slice(0, -1), `${mine}.x`];
    for (const value of [...forged.slice(0, 5), other.jar.get('lp_device')])
      expect(await browser(a, `lp_device=${value}`).login(PASSWORD), value).toBe(429);
    expect(await browser(a, `lp_device=${mine}`).login(PASSWORD)).toBe(200);
  });

  it('gilt nur für das Passwort, mit dem es angemeldet war', async () => {
    const a = await makeApp();
    // someone who knew the old password signed in many times and kept the cookies
    const old = [];
    for (let i = 0; i < 5; i++) {
      const b = browser(a);
      await b.login(PASSWORD);
      old.push(b);
    }
    resetPassword(a.home, 'neues-Passwort');
    const answers = [];
    for (const b of old) for (let i = 0; i < 10; i++) answers.push(await b.login(`geraten-${i}`));
    expect(answers.filter((s) => s === 401)).toHaveLength(10);
  });

  it('eine Sitzung führt immer zum selben Zähler', async () => {
    const a = await makeApp();
    const answers = [];
    // a copied session asks for a new cookie each time
    for (let i = 0; i < 12; i++) {
      const thief = browser(a, a.h.cookie);
      if (i % 2) await thief.call('GET', '/api/session');
      const r: Response = await thief.call('POST', '/api/password', {
        current: `geraten-${i}`,
        next: 'neues-Passwort',
      });
      answers.push(r.statusCode);
    }
    expect(answers).toEqual([...Array(10).fill(401), 429, 429]);
  });
});

describe('Große Anfragen ohne Anmeldung', () => {
  it('werden abgelehnt, bevor sie gelesen sind', async () => {
    const a = await makeApp();
    const password = 'x'.repeat(20_000);
    for (const url of ['/api/login', '/api/setup', '/api/logout'])
      expect((await browser(a).call('POST', url, { password })).statusCode, url).toBe(
        url === '/api/logout' ? 401 : 413,
      );
    expect(await browser(a).login('x'.repeat(10_000))).toBe(401);
  });
});
