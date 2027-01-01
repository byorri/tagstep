// Update and way back with the packed Windows versions themselves (their own node.exe and code), one data folder and one
// browser profile: old, new, old, new. After every change the database and the pictures must be the same, the browser is
// still signed in, and text typed while no server was running arrives. At the end the new version loses its server without
// warning (as in a power cut) and restores the backup written before the last update.
//   node e2e/versionswechsel.mjs <staging folder of the old version> <staging folder of the new version>
// Throwaway data folder, port 8474, Microsoft Edge without a window.
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { png, seedNotes } from '../tests/notes-fixture.ts';
import { setupCode } from './setup-code.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [OLD, NEW] = process.argv.slice(2).map((dir) => resolve(dir));
const BASE = 'http://localhost:8474';
const PASSWORD = 'wechsel-e2e-only'; // test value for a throwaway data folder
const TOKEN = 'x'.repeat(40);
const DAY = '2026-12-15';
const temp = mkdtempSync(join(tmpdir(), 'lernpilot-wechsel-'));
const HOME = join(temp, 'daten');
mkdirSync(HOME);
const TARGET = join(temp, 'zweites-ziel');
mkdirSync(TARGET);
writeFileSync(join(HOME, 'config.json'), JSON.stringify({ backupTargets: [TARGET] }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, note = '') => {
  if (!ok) fails++;
  console.log(`${ok ? 'OK    ' : 'FEHLER'}  ${name}${note ? `  (${note})` : ''}`);
};

let proc;
async function start(dir) {
  const env = {
    ...process.env,
    LERNPILOT_HOME: HOME,
    LERNPILOT_PORT: '8474',
    LERNPILOT_CONTROL: TOKEN,
    LERNPILOT_DEPLOYMENT: 'windows',
  };
  proc = spawn(join(dir, 'runtime', 'node.exe'), ['server/main.ts'], { cwd: join(dir, 'app'), env, stdio: 'ignore' });
  for (let i = 0; i < 120; i++) {
    const r = await fetch(`${BASE}/api/health`).then(
      (r) => r.json(),
      () => null,
    );
    if (r?.ok) return r.version;
    await sleep(250);
  }
  throw new Error('Server antwortet nicht');
}
/** An orderly end, as the starter does it. */
async function stop() {
  const gone = new Promise((r) => proc.on('exit', r));
  await fetch(`${BASE}/api/control/stop`, { method: 'POST', headers: { Origin: BASE, 'x-lernpilot-control': TOKEN } });
  return gone;
}

let ctx;
let page;
const errors = [];
async function browser() {
  ctx = await chromium.launchPersistentContext(join(temp, 'browser'), {
    channel: 'msedge',
    chromiumSandbox: true,
    headless: true,
    viewport: { width: 1280, height: 860 },
  });
  // the one linked picture in the test notes: the result must not depend on the internet
  await ctx.route('https://example.org/**', (route) => route.fulfill({ contentType: 'image/png', body: png(9) }));
  page = ctx.pages()[0] ?? (await ctx.newPage());
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/#/tag/${DAY}`);
}
const editor = () => page.locator('.lp-editor .bn-editor');
const type = async (text) => {
  await editor().waitFor();
  await editor().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
};
const onServer = () => page.evaluate(async (d) => JSON.stringify(await (await fetch(`/api/days/${d}`)).json()), DAY);

try {
  let from = await start(OLD);
  let cookie = '';
  const call = async (method, url, body, type) => {
    const headers = {
      Origin: BASE,
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { 'Content-Type': type ?? 'application/json' }),
    };
    const r = await fetch(BASE + url, {
      method,
      headers,
      body: type || body === undefined ? body : JSON.stringify(body),
    });
    cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  // versions up to 0.7.0-beta.7 need no code
  const code = existsSync(join(HOME, 'einrichtungscode.txt')) ? setupCode(HOME) : '';
  await call('POST', '/api/setup', { password: PASSWORD, code });
  await seedNotes(call);
  await browser();
  await page.getByLabel('Passwort').fill(PASSWORD);
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await editor().waitFor();
  await type(' angefangen');
  await sleep(2500);
  check(
    `${from}: Ausgangsstand mit 3 Tagen, Bildern, Versionen und einer Konfliktkopie`,
    (await onServer()).includes('angefangen'),
  );

  const savedDoc = async () => JSON.stringify((await call('GET', `/api/days/${DAY}`)).json.doc);
  let beforeUpdate = '';
  for (const [i, dir] of [NEW, OLD, NEW].entries()) {
    beforeUpdate = await savedDoc();
    check(`${from}: geordnet beendet`, (await stop()) === 0);
    // the server is gone, the page is still open: this text exists only in the browser
    await type(` ohne Server ${i + 1}`);
    await sleep(1500);
    await ctx.close();
    const before = join(temp, `vorher-${i}`);
    cpSync(HOME, before, { recursive: true });
    const to = await start(dir);
    let compared = '';
    try {
      const args = ['tools/release/compare-copy.mjs', join(before, 'lernpilot.db'), HOME, '--gleiche-revisionen'];
      compared = execFileSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' });
    } catch (e) {
      compared = e.stdout || e.message;
    }
    const facts = /"tage".*"imTextVerwendet":\d+/.exec(compared)?.[0].replaceAll('"', '') ?? '';
    check(
      `${from} auf ${to}: Integrität, Tage, Revisionen, Versionen, Bilder identisch`,
      compared.includes('Vergleich ok'),
      facts || compared.slice(0, 300),
    );
    const config = (home) => JSON.stringify(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')));
    check(`${from} auf ${to}: Einstellungen des Servers unverändert`, config(before) === config(HOME));
    const snaps = readdirSync(join(HOME, 'backups', 'db')).filter((f) => f.endsWith(`-vor-${to}.sqlite`));
    check(`${from} auf ${to}: Sicherung vor dem Wechsel angelegt`, snaps.length >= 1, `${snaps.length}`);
    errors.length = 0;
    await browser();
    await editor().waitFor({ timeout: 15000 });
    check(`${from} auf ${to}: Browser weiter angemeldet`, !(await page.getByLabel('Passwort').count()));
    let day = '';
    for (let t = 0; t < 60 && !day.includes(`ohne Server ${i + 1}`); t++) {
      await sleep(250);
      day = await onServer();
    }
    check(`${from} auf ${to}: Text ohne Server ist angekommen`, day.includes(`ohne Server ${i + 1}`));
    // a tab may still run the pages of the version before once (service worker); after loading again it is the new one
    await page.reload();
    await editor().waitFor();
    await sleep(1000);
    const pictures = await page.evaluate(() =>
      [...document.querySelectorAll('.lp-editor img[src*="/files/"]')].map((p) => p.naturalWidth),
    );
    check(
      `${from} auf ${to}: Bild wird angezeigt, keine Fehler in der Konsole`,
      pictures.length > 0 && pictures.every(Boolean) && !errors.length,
      errors.join(' | ').slice(0, 300),
    );
    from = to;
  }
  const copies = (await call('GET', '/api/days/2026-12-15/revisions')).json;
  check('Keine Konfliktkopie durch die Wechsel', !(copies.revisions ?? copies).some((r) => r.kind === 'konflikt'));

  await type(' vor dem Absturz');
  await sleep(2500);
  const latest = await savedDoc();
  const gone = new Promise((r) => proc.on('exit', r));
  proc.kill('SIGKILL');
  await gone;
  await start(NEW);
  check(
    `${from}: nach hartem Ende ohne Beenden ist alles da`,
    latest.includes('vor dem Absturz') && (await savedDoc()) === latest,
  );

  const { local } = (await call('GET', '/api/restore/sources')).json;
  const snap = local
    .filter((b) => b.name.endsWith(`-vor-${from}.sqlite`))
    .sort((a, b) => (a.name < b.name ? 1 : -1))[0];
  const plan = (await call('POST', '/api/restore/check', { name: snap?.name })).json;
  const restored = await call('POST', '/api/restore/apply', { id: plan.id, password: PASSWORD });
  check(
    `${from}: Sicherung von vor dem Update wiederhergestellt, Eintrag genau wie davor`,
    restored.status === 200 && (await savedDoc()) === beforeUpdate,
    snap?.name,
  );
  const undone = await call('POST', '/api/restore/undo', { password: PASSWORD });
  check(`${from}: Wiederherstellung rückgängig gemacht`, undone.status === 200 && (await savedDoc()) === latest);
} finally {
  await ctx?.close().catch(() => {});
  if (proc && proc.exitCode === null) await stop().catch(() => proc.kill());
  if (existsSync(temp)) rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
console.log(`FERTIG, Fehler: ${fails}`);
process.exit(fails ? 1 : 0);
