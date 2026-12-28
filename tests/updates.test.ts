// The update function of the installed app (ADR 0011): check, download, the hand-over to the starter, the result
// after the restart and the way back; all against a simulated GitHub.
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../server/app.ts';
import { localBackupDir } from '../server/backup.ts';
import { extractBackupFile, writeBackupFile } from '../server/backupFile.ts';
import { type Deployment, loadConfig } from '../server/config.ts';
import { openDb } from '../server/db.ts';
import { loginFile, writeGrant } from '../server/githubLogin.ts';
import { sha256 } from '../server/release.ts';
import { newSetupCode } from '../server/setupCode.ts';
import type { Fetch } from '../server/updateFeed.ts';
import { Updates, updatesDir } from '../server/updates.ts';
import type { Vault } from '../server/windowsVault.ts';
import { github, KEY, manifest, NOW, REPO, release, SETUP, signedFiles, VAULT } from './fakeGithub.ts';
import { ORIGIN } from './helpers.ts';

const B2 = manifest({
  sequence: 2,
  version: '0.7.0-beta.2',
  windows: { ...manifest().windows, file: 'LernPilot-Setup-0.7.0-beta.2.exe' },
});
const B3 = manifest();

function setup(
  opts: {
    deployment?: Deployment;
    installed?: string;
    fetch?: Fetch;
    home?: string;
    now?: () => Date;
    vault?: Vault;
    repo?: string;
    /** the shipped version has none: updates come from a public repository */
    clientId?: string;
  } = {},
) {
  const home = opts.home ?? mkdtempSync(join(tmpdir(), 'lernpilot-upd-'));
  const db = openDb(join(home, 'lernpilot.db'));
  const lines: string[] = [];
  const u = new Updates({
    home,
    deployment: opts.deployment ?? 'windows',
    installed: opts.installed ?? '0.7.0-beta.2',
    product: {
      appId: 'APP',
      release: {
        releaseRepository: opts.repo ?? REPO,
        keys: [KEY.key],
        githubAppClientId: 'clientId' in opts ? opts.clientId : 'Iv1.test',
      },
    },
    db,
    fetch: opts.fetch ?? github([release('v0.7.0-beta.3', B3), release('v0.7.0-beta.2', B2)]).fetch,
    now: opts.now ?? (() => NOW),
    signalStarter: (l) => lines.push(l),
    vault: opts.vault ?? VAULT,
  });
  return { u, home, db, lines };
}

const json = (b: unknown) => new Response(JSON.stringify(b));
const TOKENS = { access_token: 'a1', expires_in: 28800, refresh_token: 'r1', refresh_token_expires_in: 15811200 };
/** GitHub's sign-in with a code; `token` answers the polls */
const signIn =
  (token: () => Promise<Response>): Fetch =>
  async (input) => {
    const url = String(input);
    if (url.endsWith('/login/device/code'))
      return json({
        device_code: 'dc',
        user_code: 'AB-12',
        verification_uri: 'https://github.com/login/device',
        interval: 5,
        expires_in: 900,
      });
    return url.endsWith('/user') ? json({ login: 'tester' }) : token();
  };

async function downloaded(u: Updates) {
  u.startDownload();
  for (let i = 0; i < 100 && u.status().download && !u.status().download?.error; i++)
    await new Promise((r) => setTimeout(r, 10));
  return u.status();
}

describe('update function', () => {
  it('does nothing in an installation from source', async () => {
    const { u } = setup({ deployment: 'local' });
    const s = await u.check();
    expect(s.enabled).toBe(false);
    expect(s.lastCheck).toBeUndefined();
  });

  it('asks nobody while product.json names no release repository', async () => {
    const fetch = vi.fn<Fetch>();
    const { u } = setup({ repo: 'OFFEN', fetch });
    expect((await u.check()).enabled).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks once about the automatic check and keeps the answer', () => {
    const { u, home } = setup();
    expect(u.status().auto).toBeNull();
    u.setAuto(true);
    expect(setup({ home }).u.status().auto).toBe(true);
  });

  it('offers the newer version, keeps the offer over a restart and drops it when the stored copy was changed', async () => {
    const { u, home } = setup();
    const s = await u.check();
    expect(s.offer).toMatchObject({ version: '0.7.0-beta.3', source: 'github', downloadable: true, downloaded: false });
    expect(s.offer?.notes).toContain('Updates in der App');
    expect(setup({ home }).u.status().offer?.version).toBe('0.7.0-beta.3');

    const file = join(updatesDir(home), 'status.json');
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    const m = JSON.parse(Buffer.from(stored.offer.manifest, 'base64').toString('utf8'));
    stored.offer.manifest = Buffer.from(JSON.stringify({ ...m, version: '9.9.9' })).toString('base64');
    writeFileSync(file, JSON.stringify(stored));
    expect(setup({ home }).u.status().offer).toBeUndefined();
  });

  it('keeps the last offer when offline, drops it when the update information is not trustworthy', async () => {
    const gh = github([release('v0.7.0-beta.3', B3)]);
    const { u, home } = setup({ fetch: gh.fetch });
    await u.check();
    const offline = setup({ home, fetch: async () => Promise.reject(new TypeError('fetch failed')) }).u;
    let s = await offline.check();
    expect(s.error?.kind).toBe('offline');
    expect(s.offer?.version).toBe('0.7.0-beta.3');

    const bad = signedFiles(manifest({ sequence: 4, version: '0.7.0-beta.4' }));
    const tampered = github([
      {
        tag: 'v0.7.0-beta.4',
        files: {
          'manifest-beta.json': Buffer.from(bad.bytes.toString().replace('beta.4', 'beta.5')),
          'manifest-beta.json.sig': bad.sig,
        },
      },
    ]);
    s = await setup({ home, fetch: tampered.fetch }).u.check();
    expect(s.error?.kind).toBe('ungueltig');
    expect(s.offer).toBeUndefined();
  });

  it('downloads the new setup and the installed one for the way back, checked against the signed manifests', async () => {
    const { u, home } = setup();
    await u.check();
    const s = await downloaded(u);
    expect(s.download).toBeUndefined();
    expect(s.offer?.downloaded).toBe(true);
    expect(
      readdirSync(updatesDir(home))
        .filter((f) => f.endsWith('.exe'))
        .sort(),
    ).toEqual(['LernPilot-Setup-0.7.0-beta.2.exe', 'LernPilot-Setup-0.7.0-beta.3.exe']);
  });

  it('reports a cut download and keeps nothing of it', async () => {
    const { u, home } = setup({ fetch: github([release('v0.7.0-beta.3', B3)], { cut: true }).fetch });
    await u.check();
    const s = await downloaded(u);
    expect(s.download?.error).toMatch(/unvollständig|beschädigt|Prüfsumme/);
    expect(readdirSync(updatesDir(home)).filter((f) => f.endsWith('.exe') || f.endsWith('.part'))).toEqual([]);
  });

  it('installs only after a checked backup and hands the verified setup to the starter', async () => {
    const { u, home, lines } = setup();
    await u.check();
    await downloaded(u);
    const s = await u.install();
    expect(s.install).toMatchObject({ version: '0.7.0-beta.3', from: '0.7.0-beta.2', target: 'neu' });
    expect(readdirSync(join(localBackupDir(home), 'db')).some((f) => f.includes('vor-update-0.7.0-beta.3'))).toBe(true);
    const line = lines.at(-1) ?? '';
    expect(line.startsWith('LERNPILOT_UPDATE ')).toBe(true);
    const msg = JSON.parse(line.slice('LERNPILOT_UPDATE '.length));
    expect(msg).toMatchObject({ sha256: B3.windows.sha256 });
    expect(msg.file).toBe(B3.windows.file);
    expect(existsSync(join(updatesDir(home), msg.file))).toBe(true);
  });

  it('refuses to install a setup that changed after the download, and deletes it', async () => {
    const { u, home } = setup();
    await u.check();
    await downloaded(u);
    writeFileSync(join(updatesDir(home), B3.windows.file), 'manipuliert');
    await expect(u.install()).rejects.toThrow(/beschädigt/);
    expect(existsSync(join(updatesDir(home), B3.windows.file))).toBe(false);
  });

  it('reports the result after the restart and offers the previous version', async () => {
    const { u, home } = setup();
    await u.check();
    await downloaded(u);
    await u.install();
    const after = setup({ home, installed: '0.7.0-beta.3' }).u;
    after.start();
    after.stop();
    const s = after.status();
    expect(s.result).toMatchObject({ ok: true, from: '0.7.0-beta.2', to: '0.7.0-beta.3' });
    expect(s.offer).toBeUndefined();
    expect(s.rollback).toEqual({ version: '0.7.0-beta.2', possible: true });
  });

  it('reports an update that did not complete; the old version keeps running', async () => {
    const { u, home } = setup();
    await u.check();
    await downloaded(u);
    await u.install();
    const again = setup({ home }).u;
    again.start();
    again.stop();
    expect(again.status().result).toMatchObject({ ok: false, to: '0.7.0-beta.3' });
    expect(again.status().install).toBeUndefined();
  });

  it('reports a setup that Windows refused to start', async () => {
    const { u, home } = setup();
    await u.check();
    await downloaded(u);
    await u.install();
    writeFileSync(
      join(updatesDir(home), 'setup-fehler.txt'),
      'Windows hat das Setup nicht gestartet (Smart App Control).',
    );
    const next = setup({ home });
    next.u.start();
    next.u.stop();
    expect(next.u.status().result).toMatchObject({ ok: false, message: expect.stringContaining('Smart App Control') });
    expect(next.u.status().install).toBeUndefined();
    expect(next.lines).toEqual([]);
    expect(existsSync(join(updatesDir(home), 'setup-fehler.txt'))).toBe(false);
  });

  it('takes file and checksum for the starter only from a signed manifest, never from the status file', async () => {
    const { u, home, lines } = setup();
    await u.check();
    await downloaded(u);
    const file = join(updatesDir(home), 'status.json');
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    for (const k of stored.setups) {
      const m = JSON.parse(Buffer.from(k.manifest, 'base64').toString('utf8'));
      k.manifest = Buffer.from(JSON.stringify({ ...m, windows: { ...m.windows, sha256: 'f'.repeat(64) } })).toString(
        'base64',
      );
    }
    writeFileSync(file, JSON.stringify(stored));
    const again = setup({ home });
    expect(again.u.status().offer?.downloaded).toBe(false);
    await expect(again.u.install()).rejects.toThrow(/nicht \(mehr\) geladen/);
    expect([...lines, ...again.lines]).toEqual([]);
  });

  it('takes only the setup the current offer names, not an older one of the same version', async () => {
    const { u, home, lines } = setup({ fetch: async () => Promise.reject(new TypeError('offline')) });
    const first = signedFiles(manifest({ sequence: 3 }));
    u.importManifest(first.bytes.toString('utf8'), first.sig);
    const file = join(home, 'setup.exe');
    writeFileSync(file, SETUP);
    await u.importSetup(file);
    const other = Buffer.from('anderes-setup-0.7.0-beta.3');
    const second = signedFiles(
      manifest({ sequence: 4, windows: { ...manifest().windows, size: other.length, sha256: sha256(other) } }),
    );
    const s = u.importManifest(second.bytes.toString('utf8'), second.sig);
    expect(s.offer).toMatchObject({ version: '0.7.0-beta.3', downloaded: false });
    await expect(u.install()).rejects.toThrow(/nicht \(mehr\) geladen/);
    expect(lines).toEqual([]);
  });

  it('does not offer a stored version older than a release seen since', async () => {
    const { u, home } = setup();
    await u.check();
    const file = join(updatesDir(home), 'status.json');
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    stored.sequences.beta = 9;
    writeFileSync(file, JSON.stringify(stored));
    expect(setup({ home }).u.status().offer).toBeUndefined();
  });

  it('keeps the setups of the versions before when the installation moves to another channel', async () => {
    const { u, home } = setup();
    await u.check();
    await downloaded(u);
    setup({ home, installed: '0.7.0' }).u.tidy();
    expect(
      readdirSync(updatesDir(home))
        .filter((f) => f.endsWith('.exe'))
        .sort(),
    ).toEqual(['LernPilot-Setup-0.7.0-beta.2.exe', 'LernPilot-Setup-0.7.0-beta.3.exe']);
  });

  it('does not show or install an offer whose update information has expired', async () => {
    const { u, home } = setup();
    await u.check();
    await downloaded(u);
    const later = setup({ home, now: () => new Date('2027-04-01T00:00:00Z') });
    expect(later.u.status().offer).toBeUndefined();
    await expect(later.u.install()).rejects.toThrow(/kein geladenes Update/);
    expect(later.lines).toEqual([]);
  });

  it('updates from LernPilot to Tagstep and back, although the setup files carry different names', async () => {
    const B4 = manifest({
      sequence: 4,
      version: '0.7.0-beta.4',
      windows: { ...manifest().windows, file: 'Tagstep-Setup-0.7.0-beta.4.exe' },
    });
    const fetch = github([release('v0.7.0-beta.4', B4), release('v0.7.0-beta.3', B3)]).fetch;
    const file = (lines: string[]) => JSON.parse((lines.at(-1) ?? '').slice('LERNPILOT_UPDATE '.length)).file;
    const before = setup({ installed: '0.7.0-beta.3', fetch });
    await before.u.check();
    await downloaded(before.u);
    await before.u.install();
    expect(file(before.lines)).toBe('Tagstep-Setup-0.7.0-beta.4.exe');

    const after = setup({ home: before.home, installed: '0.7.0-beta.4', fetch });
    after.u.start();
    after.u.stop();
    expect(after.u.status().result).toMatchObject({ ok: true, from: '0.7.0-beta.3', to: '0.7.0-beta.4' });
    expect(after.u.status().rollback).toEqual({ version: '0.7.0-beta.3', possible: true });
    await after.u.install('vorher');
    expect(file(after.lines)).toBe('LernPilot-Setup-0.7.0-beta.3.exe');
  });

  it('says before installing whether the way back will be one click', async () => {
    const viaGithub = setup();
    await viaGithub.u.check();
    expect((await downloaded(viaGithub.u)).offer?.wayBack).toBe(true);
    const byHand = setup({ fetch: async () => Promise.reject(new TypeError('offline')) });
    const f = signedFiles(B3);
    byHand.u.importManifest(f.bytes.toString('utf8'), f.sig);
    const setupFile = join(byHand.home, 'setup.exe');
    writeFileSync(setupFile, SETUP);
    expect((await byHand.u.importSetup(setupFile)).offer).toMatchObject({ downloaded: true, wayBack: false });
  });

  it('offers no one-click way back once the new version changed the database', async () => {
    const { u, home } = setup();
    await u.check();
    await downloaded(u);
    await u.install();
    const after = setup({ home, installed: '0.7.0-beta.3' });
    after.u.start();
    after.u.stop();
    after.db.exec(
      `PRAGMA user_version = ${(after.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version + 1}`,
    );
    const r = after.u.status().rollback;
    expect(r).toMatchObject({ version: '0.7.0-beta.2', possible: false });
    expect(r?.reason).toMatch(/Sicherung wiederherstellen/);
    await expect(after.u.install('vorher')).rejects.toThrow(/umgestellt/);
  });

  it('takes files chosen by hand only when signature and checksum match', async () => {
    const { u, home } = setup({ fetch: async () => Promise.reject(new TypeError('offline')) });
    const s = signedFiles(B3);
    expect(() => u.importManifest(s.bytes.toString('utf8').replace('beta.3"', 'beta.9"'), s.sig)).toThrow();
    expect(u.importManifest(s.bytes.toString('utf8'), s.sig).offer).toMatchObject({
      version: '0.7.0-beta.3',
      source: 'datei',
    });

    const wrong = join(home, 'falsch.exe');
    writeFileSync(wrong, 'etwas anderes');
    await expect(u.importSetup(wrong)).rejects.toThrow(/passt nicht/);
    expect(existsSync(wrong)).toBe(false);

    const right = join(home, 'richtig.exe');
    writeFileSync(right, SETUP);
    expect((await u.importSetup(right)).offer?.downloaded).toBe(true);
  });

  it('keeps the GitHub sign-in out of the backup before the update, the backup file and the starter line', async () => {
    const { u, home, db, lines } = setup();
    const secret = 'ghu_NurInDerAnmeldedatei';
    writeGrant(home, { accessToken: secret, refreshToken: `${secret}_r`, connectedAt: NOW.toISOString() }, VAULT);
    await u.check();
    await downloaded(u);
    await u.install();
    const zip = join(home, 'sicherung.zip');
    await writeBackupFile(db, home, 'windows', () => createWriteStream(zip));
    const unpacked = join(home, 'entpackt');
    await extractBackupFile(zip, unpacked);
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
      );
    const seen = [
      ...files(localBackupDir(home)),
      ...files(unpacked),
      join(updatesDir(home), 'status.json'),
      loginFile(home),
    ];
    expect(seen.length).toBeGreaterThan(3);
    for (const f of seen) expect(readFileSync(f).includes(secret), f).toBe(false);
    expect(lines.join('\n')).not.toContain(secret);
  });

  it('gives nothing more once GitHub has withdrawn the access, also for an update found before', async () => {
    const access = { token: 'ghu_mitglied' as string };
    const { u, home } = setup({
      fetch: github([release('v0.7.0-beta.3', B3), release('v0.7.0-beta.2', B2)], access).fetch,
    });
    writeGrant(home, { accessToken: 'ghu_mitglied', connectedAt: NOW.toISOString(), login: 'tester' }, VAULT);
    expect((await u.check()).offer?.downloadable).toBe(true);

    access.token = 'entzogen'; // the account was removed: GitHub answers 404 to its token
    const s = await downloaded(u);
    expect(s.download?.error).toMatch(/Kein Zugriff/);
    expect(s.offer?.downloaded).toBe(false);
    await expect(u.install()).rejects.toThrow(/nicht \(mehr\) geladen/);
    expect((await u.check()).error).toMatchObject({ kind: 'zugang', message: expect.stringMatching(/Beta-Team/) });
  });

  it('moves from the private to the public repository: no sign-in any more, the old one deleted, the way back stays', async () => {
    const B4 = manifest({
      sequence: 4,
      version: '0.7.0-beta.4',
      windows: { ...manifest().windows, file: 'Tagstep-Setup-0.7.0-beta.4.exe' },
    });
    const closed = github([release('v0.7.0-beta.3', B3), release('v0.7.0-beta.2', B2)], { token: 'ghu_mitglied' });
    const before = setup({ fetch: closed.fetch });
    writeGrant(before.home, { accessToken: 'ghu_mitglied', connectedAt: NOW.toISOString(), login: 'tester' }, VAULT);
    await before.u.check();
    await downloaded(before.u);
    await before.u.install();
    // the access ran out before the new version started: its message must not stay either
    const file = join(updatesDir(before.home), 'status.json');
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...stored, error: { kind: 'zugang', message: 'x', at: NOW.toISOString() } }));

    const next = { home: before.home, installed: '0.7.0-beta.3', clientId: undefined };
    const empty = github([]);
    const after = setup({ ...next, fetch: empty.fetch }).u;
    after.start();
    after.stop();
    expect(existsSync(loginFile(before.home))).toBe(false);
    expect(after.status()).toMatchObject({
      login: { offered: false },
      result: { ok: true, to: '0.7.0-beta.3' },
      rollback: { version: '0.7.0-beta.2', possible: true },
    });
    expect(after.status().login.connected).toBeUndefined();
    expect(after.status().error).toBeUndefined();
    // the public repository holds no release yet: nothing to offer, and no error
    const s = await after.check();
    expect(s).toMatchObject({ lastCheck: NOW.toISOString() });
    expect(s.error ?? s.offer).toBeUndefined();

    const open = github([release('v0.7.0-beta.4', B4), release('v0.7.0-beta.3', B3)]);
    const { u } = setup({ ...next, fetch: open.fetch });
    expect((await u.check()).offer?.version).toBe('0.7.0-beta.4');
    expect((await downloaded(u)).offer).toMatchObject({ downloaded: true, wayBack: true });
    expect([...empty.seen, ...open.seen].some((r) => r.auth)).toBe(false);
  });

  it('starts although the old sign-in cannot be deleted', () => {
    const home = mkdtempSync(join(tmpdir(), 'lernpilot-upd-'));
    mkdirSync(join(loginFile(home), 'gesperrt'), { recursive: true }); // rmSync refuses a folder, as a held file
    const { u } = setup({ home, clientId: undefined });
    expect(() => u.start()).not.toThrow();
    u.stop();
  });

  it('drops an offer that has expired, and says so instead of calling it untrustworthy', async () => {
    const { u, home } = setup();
    await u.check();
    const later = setup({ home, now: () => new Date('2027-04-01T00:00:00Z') });
    const s = await later.u.check();
    expect(s.error).toMatchObject({ kind: 'abgelaufen', message: expect.stringContaining('Es wurde nichts geladen') });
    expect(s.offer).toBeUndefined();
    expect(JSON.parse(readFileSync(join(updatesDir(home), 'status.json'), 'utf8')).offer).toBeUndefined();
  });

  it('forgets the GitHub sign-in on "Verbindung trennen"', () => {
    const { u } = setup();
    writeGrant(u.d.home, { accessToken: 'ghu_x', connectedAt: NOW.toISOString(), login: 'tester' }, VAULT);
    expect(u.status().login.connected?.login).toBe('tester');
    expect(u.disconnect().login.connected).toBeUndefined();
    expect(u.grant()).toBeUndefined();
  });

  it('does not save a sign-in that GitHub confirms only after "Verbindung trennen"', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let answer: (r: Response) => void = () => {};
      const { u } = setup({
        fetch: signIn(
          () =>
            new Promise((r) => {
              answer = r;
            }),
        ),
      });
      await u.connect();
      await vi.advanceTimersByTimeAsync(5000); // the first poll is now waiting for GitHub
      u.disconnect();
      answer(json(TOKENS));
      await vi.advanceTimersByTimeAsync(10);
      expect(u.grant()).toBeUndefined();
      expect(u.status().login).toEqual({ offered: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('says so and stays disconnected when Windows cannot protect the sign-in', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const vault: Vault = {
        ...VAULT,
        protect: () => {
          throw new Error('exit 3');
        },
      };
      const { u, home } = setup({ fetch: signIn(async () => json(TOKENS)), vault });
      await u.connect();
      await vi.advanceTimersByTimeAsync(5000);
      expect(u.status()).toMatchObject({ login: { offered: true }, error: { kind: 'speichern' } });
      expect(u.status().login.pending).toBeUndefined();
      expect(existsSync(loginFile(home))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Docker only informs: no download, no installation', async () => {
    const { u } = setup({ deployment: 'docker' });
    const s = await u.check();
    expect(s.offer?.version).toBe('0.7.0-beta.3');
    expect(s.canInstall).toBe(false);
    expect(() => u.startDownload()).toThrow(/Windows/);
  });
});

describe('update routes', () => {
  async function windowsApp() {
    const home = mkdtempSync(join(tmpdir(), 'lernpilot-upd-api-'));
    const cfg = { ...loadConfig(home, { backupTargets: [] }), deployment: 'windows' as const };
    const db = openDb(join(home, 'lernpilot.db'));
    const lines: string[] = [];
    const setupCode = newSetupCode(home);
    const app = await buildApp(db, cfg, {
      webRoot: join(home, 'no-web'),
      setupCode,
      updates: {
        installed: '0.7.0-beta.2',
        product: { appId: 'APP', release: { releaseRepository: REPO, keys: [KEY.key] } },
        fetch: github([release('v0.7.0-beta.3', B3), release('v0.7.0-beta.2', B2)]).fetch,
        now: () => NOW,
        signalStarter: (l) => lines.push(l),
      },
    });
    const r = await app.inject({
      method: 'POST',
      url: '/api/setup',
      headers: { host: 'localhost:8430', origin: ORIGIN },
      payload: { password: 'geheim-123', code: setupCode },
    });
    const h = { host: 'localhost:8430', origin: ORIGIN, cookie: String(r.headers['set-cookie']).split(';')[0] };
    return { app, h, lines };
  }

  it('needs a session, and installs only at the server PC itself', async () => {
    const { app, h, lines } = await windowsApp();
    expect((await app.inject({ method: 'GET', url: '/api/updates', headers: { host: h.host } })).statusCode).toBe(401);
    const s = (await app.inject({ method: 'POST', url: '/api/updates/check', headers: h })).json();
    expect(s.offer.version).toBe('0.7.0-beta.3');
    expect(s.login.offered).toBe(false);

    const remote = { ...h, 'x-forwarded-for': '100.64.0.7' };
    expect((await app.inject({ method: 'GET', url: '/api/updates', headers: remote })).json().atServer).toBe(false);
    // also through a proxy on this PC that keeps Host as localhost and leaves out X-Forwarded-For
    const proxied = { ...h, 'x-forwarded-host': 'lernpilot.example.org', 'x-forwarded-proto': 'https' };
    // and not from the page of another program on this PC (another port, same host name)
    const otherPort = { ...h, origin: 'http://localhost:3000' };
    for (const headers of [remote, proxied, otherPort])
      for (const url of ['/api/updates/download', '/api/updates/install', '/api/updates/manifest'])
        expect((await app.inject({ method: 'POST', url, headers, payload: {} })).statusCode).toBe(403);
    expect(lines).toEqual([]);
    await app.close();
  });

  it('refuses an installation without a downloaded setup', async () => {
    const { app, h } = await windowsApp();
    const r = await app.inject({ method: 'POST', url: '/api/updates/install', headers: h, payload: {} });
    expect(r.statusCode).toBe(422);
    const bad = await app.inject({
      method: 'POST',
      url: '/api/updates/install',
      headers: h,
      payload: { target: 'sofort' },
    });
    expect(bad.statusCode).toBe(400);
    await app.close();
  });
});
