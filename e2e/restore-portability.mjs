// Moving between installations (ADR 0010): notes written on a Windows-style server travel in the backup file into a
// Docker container, and from there into a fresh Windows-style server, and arrive complete each time.
//   node e2e/restore-portability.mjs [image]      default image: lernpilot:<version of package.json>
// Needs Docker in WSL with the image loaded. Uses throwaway data folders, ports 8437/8438 and 8468, and a container
// and volume of its own, all removed afterwards. Test-only passwords.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXTURE_DAYS, PDF, png, seedNotes } from '../tests/notes-fixture.ts';
import { setupCode } from './setup-code.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const IMAGE = process.argv[2] ?? `lernpilot:${VERSION}`;
const NAME = 'lernpilot-umzug-test';
const PW = { windows: 'umzug-windows-1', docker: 'umzug-docker-1', neu: 'umzug-neu-123' };
const temp = [];
const servers = [];
const results = [];
const check = (name, ok, note = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'OK    ' : 'FEHLER'}  ${name}${note ? `  (${note})` : ''}`);
};
const docker = (...args) =>
  execFileSync('wsl.exe', ['-e', 'docker', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A client with its own sign-in cookie, as one browser. */
function client(base) {
  let cookie = '';
  const call = async (method, url, body, contentType) => {
    const headers = { Origin: base };
    if (cookie) headers.cookie = cookie;
    let payload = body;
    if (body !== undefined && !contentType) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    } else if (contentType) headers['Content-Type'] = contentType;
    const r = await fetch(base + url, { method, headers, body: payload });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const buf = Buffer.from(await r.arrayBuffer());
    let json = null;
    try {
      json = JSON.parse(buf.toString('utf8'));
    } catch {
      // a file
    }
    return { status: r.status, json, buf };
  };
  return { base, call };
}

async function healthy(base, seconds = 90) {
  for (let i = 0; i < seconds * 2; i++) {
    try {
      if ((await fetch(base + '/api/health')).ok) return true;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  throw new Error(`${base} antwortet nicht`);
}

/** A server like the Windows app's: this checkout's code, its own empty data folder. */
async function windowsServer(port) {
  const home = mkdtempSync(join(tmpdir(), 'lernpilot-umzug-'));
  temp.push(home);
  const env = { ...process.env, LERNPILOT_HOME: home, LERNPILOT_PORT: String(port), LERNPILOT_DEPLOYMENT: 'windows' };
  const proc = spawn(process.execPath, ['server/main.ts'], { cwd: ROOT, env, stdio: 'ignore' });
  servers.push(proc);
  const c = client(`http://localhost:${port}`);
  await healthy(c.base);
  return { ...c, home, proc };
}

/** What has to arrive unchanged: days, versions, files (bytes), ratings, shared settings, search, topics. */
async function content(c) {
  const out = { days: {}, versions: {} };
  for (const d of FIXTURE_DAYS) {
    const day = (await c.call('GET', `/api/days/${d}`)).json;
    out.days[d] = { doc: day.doc, meta: day.meta };
    const list = (await c.call('GET', `/api/days/${d}/revisions`)).json;
    const versions = [];
    // revision numbers are lifted on a restore (ADR 0010), so stale devices notice; the content stays
    for (const v of list.revisions ?? list) {
      const full = (await c.call('GET', `/api/revisions/${v.id}`)).json;
      versions.push({ kind: full.kind ?? v.kind, createdAt: full.createdAt ?? full.created_at, doc: full.doc });
    }
    out.versions[d] = versions;
  }
  const files = [png(1), png(2), png(3), png(4), PDF];
  out.files = [];
  for (const [i, data] of files.entries()) {
    const name = `${createHash('sha256').update(data).digest('hex')}.${i < 4 ? 'png' : 'pdf'}`;
    const r = await c.call('GET', `/files/${name}`);
    out.files.push(`${name}:${r.status}:${createHash('sha256').update(r.buf).digest('hex') === name.split('.')[0]}`);
  }
  out.review = (await c.call('GET', '/api/review')).json;
  out.preferences = (await c.call('GET', '/api/preferences')).json;
  out.search = (await c.call('GET', '/api/search?q=Hauptachse')).json;
  out.tags = (await c.call('GET', '/api/tags')).json;
  return out;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const firstDifference = (a, b) => {
  for (const k of Object.keys(a)) if (!same(a[k], b[k])) return k;
  return '';
};

/** Check and apply a backup file through the API, as the dialog does. */
async function restoreFile(c, zip, password) {
  const plan = await c.call('PUT', '/api/restore/file', zip, 'application/zip');
  if (plan.status !== 200) throw new Error(`Prüfung: ${plan.status} ${JSON.stringify(plan.json)}`);
  const applied = await c.call('POST', '/api/restore/apply', { id: plan.json.id, password });
  return { plan: plan.json, applied };
}

try {
  console.log(`Image ${IMAGE}, Docker ${docker('version', '-f', '{{.Server.Version}}')}`);
  docker('image', 'inspect', IMAGE);

  // 1 Windows: write the notes, download the backup file
  const a = await windowsServer(8437);
  check(
    'Windows: Einrichtung',
    (await a.call('POST', '/api/setup', { password: PW.windows, code: setupCode(a.home) })).status === 200,
  );
  await seedNotes(a.call);
  const before = await content(a);
  check(
    'Windows: Testdaten vollständig (3 Tage, 5 Dateien, Versionen)',
    before.files.every((f) => f.endsWith(':200:true')) && before.versions['2026-12-16'].length >= 2,
  );
  // the comparisons below only mean something when there is something to compare
  const size = (v) => (Array.isArray(v) ? v.length : Object.keys(v ?? {}).length);
  const counts = `Suche ${size(before.search?.results ?? before.search)}, Themen ${size(before.tags)}, Wiederholen ${size(before.review?.cards ?? before.review)}`;
  check('Windows: Suche, Themen und Wiederholen liefern Treffer', !/ 0(,|$)/.test(counts), counts);
  const zipA = await a.call('GET', '/api/backup.zip');
  check('Windows: Sicherungsdatei heruntergeladen', zipA.status === 200, `${Math.round(zipA.buf.length / 1024)} KB`);

  // 2 into a fresh Docker container
  try {
    docker('rm', '-f', NAME);
  } catch {
    // none left over
  }
  try {
    docker('volume', 'rm', '-f', `${NAME}-daten`);
  } catch {
    // none left over
  }
  docker(
    'run',
    '-d',
    '--name',
    NAME,
    '-p',
    '127.0.0.1:8468:8080',
    '-v',
    `${NAME}-daten:/data`,
    '--read-only',
    '--tmpfs',
    '/tmp',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges:true',
    IMAGE,
  );
  const b = client('http://localhost:8468');
  await healthy(b.base);
  let code = '';
  for (let i = 0; i < 20 && !code; i++) {
    code = docker('logs', NAME).match(/Einrichtungscode für die erste Anmeldung: ([A-Z0-9-]+)/)?.[1] ?? '';
    if (!code) await sleep(500);
  }
  check(
    'Docker: Einrichtung mit Code',
    (await b.call('POST', '/api/setup', { password: PW.docker, code })).status === 200,
  );
  const intoDocker = await restoreFile(b, zipA.buf, PW.docker);
  check(
    'Docker: Prüfung erkennt die Windows-Sicherung, nichts fehlt',
    intoDocker.plan.source.deployment === 'windows' &&
      intoDocker.plan.problems.length === 0 &&
      intoDocker.plan.missingFiles === 0,
    `${intoDocker.plan.content?.days} Tage, ${intoDocker.plan.content?.files} Dateien`,
  );
  check(
    'Docker: wiederhergestellt',
    intoDocker.applied.status === 200,
    JSON.stringify(intoDocker.applied.json).slice(0, 80),
  );
  const inDocker = await content(b);
  check('Docker: Inhalt gleich wie unter Windows', same(before, inDocker), firstDifference(before, inDocker));
  const relogin = client(b.base);
  check(
    'Docker: eigenes Passwort gilt weiter',
    (await relogin.call('POST', '/api/login', { password: PW.docker })).status === 200,
  );
  const foreign = client(b.base);
  check(
    'Docker: Windows-Passwort gilt dort nicht',
    (await foreign.call('POST', '/api/login', { password: PW.windows })).status !== 200,
  );

  // 3 back into a fresh Windows installation
  const zipB = await b.call('GET', '/api/backup.zip');
  check('Docker: Sicherungsdatei heruntergeladen', zipB.status === 200, `${Math.round(zipB.buf.length / 1024)} KB`);
  const zipPath = join(mkdtempSync(join(tmpdir(), 'lernpilot-umzug-datei-')), 'aus-docker.zip');
  temp.push(dirname(zipPath));
  writeFileSync(zipPath, zipB.buf);
  const c = await windowsServer(8438);
  await c.call('POST', '/api/setup', { password: PW.neu, code: setupCode(c.home) });
  const intoWindows = await restoreFile(c, readFileSync(zipPath), PW.neu);
  check(
    'Windows neu: Prüfung erkennt die Docker-Sicherung, nichts fehlt',
    intoWindows.plan.source.deployment === 'docker' &&
      intoWindows.plan.problems.length === 0 &&
      intoWindows.plan.missingFiles === 0,
  );
  check('Windows neu: wiederhergestellt', intoWindows.applied.status === 200);
  const back = await content(c);
  check('Windows neu: Inhalt gleich wie am Anfang', same(before, back), firstDifference(before, back));
} catch (e) {
  check(`Abbruch: ${e.message}`, false);
} finally {
  for (const p of servers) p.kill();
  try {
    docker('rm', '-f', NAME);
    docker('volume', 'rm', '-f', `${NAME}-daten`);
  } catch {
    // nothing to remove
  }
  await sleep(500);
  for (const t of temp) rmSync(t, { recursive: true, force: true, maxRetries: 5 });
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} bestanden`);
process.exit(failed ? 1 : 0);
