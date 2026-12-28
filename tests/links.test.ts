// Links to other sites from the window of the Windows app (ADR 0020): what the server hands to the starter, and for whom.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PRODUCT } from '../shared/product.ts';
import { makeApp } from './helpers.ts';

async function windowsApp() {
  const opened: string[] = [];
  const { app, h } = await makeApp({ deployment: 'windows', options: { openLink: (url) => opened.push(url) } });
  const open = async (url: unknown, headers: Record<string, string> = h) =>
    (await app.inject({ method: 'POST', url: '/api/links/open', headers, payload: { url } })).statusCode;
  const session = async (headers: Record<string, string> = h) =>
    (await app.inject({ method: 'GET', url: '/api/session', headers })).json();
  const { cookie: _, ...signedOut } = h;
  return { opened, open, session, h, signedOut };
}
const starter = readFileSync(new URL('../tools/package/launcher/Starter.cs', import.meta.url), 'utf8');
/** the check the starter makes itself */
const starterTakes = new RegExp(starter.match(/IsMatch\(link, "(\^https[^"]+)\\\\z"\)/)?.[1] + '$');

it('gibt Webadressen weiter, in einer Schreibweise ohne Leerzeichen und Anführungszeichen', async () => {
  const { open, opened } = await windowsApp();
  for (const url of [
    'https://developer.mozilla.org/de/docs/Web/CSS',
    'http://localhost:3000/übung?name=a b#"x"',
    'https://straße.example/" --incognito "',
    'HTTPS://Example.org',
  ])
    expect(await open(url)).toBe(202);
  expect(opened).toEqual([
    'https://developer.mozilla.org/de/docs/Web/CSS',
    'http://localhost:3000/%C3%BCbung?name=a%20b#%22x%22',
    'https://xn--strae-oqa.example/%22%20--incognito%20%22',
    'https://example.org/',
  ]);
  for (const url of opened) expect(url).toMatch(starterTakes);
});

it('öffnet nichts anderes als Webseiten', async () => {
  const { open, opened } = await windowsApp();
  for (const url of [
    'file:///C:/Windows/System32/calc.exe',
    'C:\\Windows\\System32\\calc.exe',
    '\\\\server\\freigabe\\programm.exe',
    'mailto:hi@example.org',
    'javascript:alert(1)',
    'ms-settings:startupapps',
    '/api/export.zip',
    '',
    undefined,
    ['https://example.org'],
    `https://example.org/${'x'.repeat(2000)}`,
  ])
    expect(await open(url)).toBe(400);
  expect(opened).toEqual([]);
  for (const line of ['file:///C:/x.exe', 'https://a.example/ --x', 'https://a.example/"', 'https://a.example/\n'])
    expect(line).not.toMatch(starterTakes);
});

it('nur für die Anmeldung an diesem PC', async () => {
  const { open, opened, session, h, signedOut } = await windowsApp();
  const phone = { ...h, 'x-forwarded-for': '100.64.0.2' };
  expect((await session()).opensLinks).toBe(true);
  expect((await session(phone)).opensLinks).toBe(false);
  expect(await open('https://example.org', phone)).toBe(403);
  expect(await open('https://example.org', { ...h, origin: 'https://fremd.example' })).toBe(403);
  expect(await open('https://example.org', signedOut)).toBe(401);
  expect(await open('file:///C:/x.exe', signedOut)).toBe(401);
  expect(opened).toEqual([]);
  // the sign-in page has one link, and nobody else on this PC can open it without end
  for (let i = 0; i < 10; i++) expect(await open(PRODUCT.website, signedOut)).toBe(202);
  expect(await open(PRODUCT.website, signedOut)).toBe(401);
  expect(await open(PRODUCT.website)).toBe(202);
});

it('die anderen Installationen überlassen Links dem Browser', async () => {
  const { app, h } = await makeApp();
  expect((await app.inject({ method: 'GET', url: '/api/session', headers: h })).json().opensLinks).toBe(false);
  const r = await app.inject({
    method: 'POST',
    url: '/api/links/open',
    headers: h,
    payload: { url: 'https://a.example' },
  });
  expect(r.statusCode).toBe(404);
});
