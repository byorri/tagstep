// Update check and download (ADR 0011) against a simulated GitHub: what is offered, and everything that is refused.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  forgetGrant,
  freshToken,
  LoginGone,
  LoginNotStored,
  loginFile,
  pollDeviceLogin,
  readGrant,
  readLogin,
  startDeviceLogin,
  writeGrant,
} from '../server/githubLogin.ts';
import { checkForUpdate, downloadSetup, FeedError, type Fetch } from '../server/updateFeed.ts';
import type { Vault } from '../server/windowsVault.ts';
import {
  github,
  KEY,
  limited,
  manifest,
  NOW,
  pair,
  REPO,
  type Rel,
  release,
  SETUP,
  signedFiles,
  VAULT,
} from './fakeGithub.ts';

const check = (fetchImpl: Fetch, over: Partial<Parameters<typeof checkForUpdate>[0]> = {}) =>
  checkForUpdate({
    feed: { repo: REPO, fetch: fetchImpl },
    keys: [KEY.key],
    appId: 'APP',
    installed: '0.7.0-beta.2',
    channels: ['beta', 'stable'],
    lastSequence: {},
    now: NOW,
    ...over,
  });

describe('update check', () => {
  it('offers the newest signed version and finds its setup', async () => {
    const gh = github([
      release('v0.7.0-beta.3', manifest()),
      release('v0.7.0-beta.2', manifest({ sequence: 2, version: '0.7.0-beta.2' })),
    ]);
    const r = await check(gh.fetch);
    expect(r.offer?.manifest.version).toBe('0.7.0-beta.3');
    expect(r.offer?.setup?.name).toBe('LernPilot-Setup-0.7.0-beta.3.exe');
    expect(r.offer?.page).toBe(`https://github.com/${REPO}/releases/tag/v0.7.0-beta.3`);
  });

  it('offers nothing when the installed version is current, also after the manifest expired', async () => {
    const gh = github([release('v0.7.0-beta.3', manifest({ expires: '2026-12-20T00:00:00Z' }))]);
    const r = await check(gh.fetch, { installed: '0.7.0-beta.3', lastSequence: { beta: 3 } });
    expect(r.offer).toBeUndefined();
    expect(r.newest[0].manifest.sequence).toBe(3);
  });

  it('refuses an expired offer, a replayed older manifest and a foreign signature', async () => {
    await expect(
      check(github([release('v0.7.0-beta.3', manifest({ expires: '2026-12-20T00:00:00Z' }))]).fetch),
    ).rejects.toMatchObject({
      kind: 'abgelaufen',
      message: expect.stringContaining('0.7.0-beta.3 galt bis 20.12.2026'),
    });
    await expect(
      check(github([release('v0.7.0-beta.3', manifest({ sequence: 2 }))]).fetch, { lastSequence: { beta: 3 } }),
    ).rejects.toThrow(/veraltet/);
    const other = pair();
    const s = signedFiles(manifest(), other.privateKey, KEY.key.id);
    const forged: Rel = {
      tag: 'v0.7.0-beta.3',
      files: { 'manifest-beta.json': s.bytes, 'manifest-beta.json.sig': s.sig },
    };
    await expect(check(github([forged]).fetch)).rejects.toThrow(/Signatur ungültig/);
  });

  it('refuses a manifest changed after signing and does not fall back to an older release', async () => {
    const s = signedFiles(manifest());
    const changed = Buffer.from(s.bytes.toString().replace('beta.3"', 'beta.9"'));
    const gh = github([
      { tag: 'v0.7.0-beta.3', files: { 'manifest-beta.json': changed, 'manifest-beta.json.sig': s.sig } },
      release('v0.7.0-beta.2', manifest({ sequence: 2, version: '0.7.0-beta.2' })),
    ]);
    const err = await check(gh.fetch).catch((e) => e);
    expect(err).toBeInstanceOf(FeedError);
    expect(err.kind).toBe('ungueltig');
  });

  it('goes by the version, not by the place in the list', async () => {
    const [b9, b10] = [9, 10].map((n) => {
      const version = `0.7.0-beta.${n}`;
      return release(`v${version}`, manifest({ version, sequence: n }));
    });
    const other: Rel = { tag: 'quellen-2027', files: { 'manifest-beta.json': 'x', 'manifest-beta.json.sig': 'x' } };
    const r = await check(github([other, b9, b10]).fetch, { lastSequence: { beta: 9 } });
    expect(r.offer?.manifest.version).toBe('0.7.0-beta.10');
    // and no older one instead when the newest fails
    const forged = { ...b10, files: { ...b10.files, 'manifest-beta.json': 'x' } };
    await expect(check(github([b9, forged]).fetch)).rejects.toMatchObject({ kind: 'ungueltig' });
  });

  it('refuses a signed manifest under the tag of another version', async () => {
    await expect(check(github([release('v0.7.0-beta.9', manifest())]).fetch)).rejects.toThrow(
      /v0\.7\.0-beta\.9: Das Manifest gehört zu 0\.7\.0-beta\.3/,
    );
  });

  it('never offers a downgrade, skips drafts, and names an intermediate version', async () => {
    expect(
      (await check(github([release('v0.7.0-beta.1', manifest({ version: '0.7.0-beta.1' }))]).fetch)).offer,
    ).toBeUndefined();
    const draft = { ...release('v0.7.0-beta.4', manifest({ version: '0.7.0-beta.4', sequence: 4 })), draft: true };
    expect((await check(github([draft, release('v0.7.0-beta.3', manifest())]).fetch)).offer?.manifest.version).toBe(
      '0.7.0-beta.3',
    );
    const r = await check(github([release('v0.7.0-beta.3', manifest({ minFrom: '0.7.0-beta.2' }))]).fetch, {
      installed: '0.7.0-beta.1',
    });
    expect(r.blockedBy).toBe('0.7.0-beta.2');
  });

  it('sends the token to api.github.com only, never to the storage host', async () => {
    const gh = github([release('v0.7.0-beta.3', manifest())], { token: 'tok' });
    await expect(check(gh.fetch)).rejects.toMatchObject({ kind: 'zugang' });
    gh.seen.length = 0;
    await check(gh.fetch, { feed: { repo: REPO, fetch: gh.fetch, token: 'tok' } });
    expect(gh.seen.filter((s) => s.auth).every((s) => new URL(s.url).hostname === 'api.github.com')).toBe(true);
    expect(gh.seen.some((s) => s.url.includes('githubusercontent') && !s.auth)).toBe(true);
  });

  it('needs no sign-in for a public repository, and says when GitHub answers no more requests', async () => {
    const gh = github([release('v0.7.0-beta.3', manifest())]);
    await check(gh.fetch);
    expect(gh.seen.some((s) => s.auth)).toBe(false);
    for (const status of [403, 429] as const)
      await expect(check(async () => limited(status))).rejects.toMatchObject({
        kind: 'grenze',
        message: expect.stringMatching(/zu viele Abfragen/),
      });
    // no access is something else, and nothing there points to a sign-in
    const err = await check(async () => new Response('{}', { status: 404 })).catch((e) => e);
    expect(err).toMatchObject({ kind: 'zugang', message: expect.stringContaining('Fehler 404') });
    expect(err.message).not.toMatch(/Anmeldung|Beta-Team/);
  });

  it('refuses redirects away from GitHub and reports no connection quietly', async () => {
    const gh = github([release('v0.7.0-beta.3', manifest())], { storage: 'example.org' });
    await expect(check(gh.fetch)).rejects.toThrow(/example\.org abgelehnt/);
    const offline: Fetch = async () => {
      throw new TypeError('fetch failed');
    };
    await expect(check(offline)).rejects.toMatchObject({ kind: 'offline' });
  });
});

describe('setup download', () => {
  const dir = () => mkdtempSync(join(tmpdir(), 'lp-update-'));

  it('keeps the setup only when size and SHA-256 match the manifest', async () => {
    const gh = github([release('v0.7.0-beta.3', manifest())]);
    const offer = (await check(gh.fetch)).offer;
    const d = dir();
    const file = await downloadSetup({ repo: REPO, fetch: gh.fetch }, offer!, d);
    expect(readFileSync(file)).toEqual(SETUP);
    expect(readdirSync(d)).toEqual(['LernPilot-Setup-0.7.0-beta.3.exe']);
  });

  it('deletes a cut or exchanged download', async () => {
    const offer = (await check(github([release('v0.7.0-beta.3', manifest())]).fetch)).offer!;
    const cut = github([release('v0.7.0-beta.3', manifest())], { cut: true });
    const d = dir();
    await expect(downloadSetup({ repo: REPO, fetch: cut.fetch }, offer, d)).rejects.toThrow(/unvollständig/);
    expect(readdirSync(d)).toEqual([]);
    const swapped = github([
      release('v0.7.0-beta.3', manifest(), {
        'LernPilot-Setup-0.7.0-beta.3.exe': Buffer.from('setup-bytes-0.7.0-beta.X'),
      }),
    ]);
    await expect(downloadSetup({ repo: REPO, fetch: swapped.fetch }, offer, d)).rejects.toThrow(/Prüfsumme/);
    expect(existsSync(join(d, 'LernPilot-Setup-0.7.0-beta.3.exe'))).toBe(false);
  });

  it('ends a download whose file cannot be written and leaves nothing behind', async () => {
    const gh = github([release('v0.7.0-beta.3', manifest())]);
    const offer = (await check(gh.fetch)).offer!;
    const d = dir();
    mkdirSync(join(d, 'LernPilot-Setup-0.7.0-beta.3.exe.part')); // in the way, like a full or locked disk
    await expect(downloadSetup({ repo: REPO, fetch: gh.fetch }, offer, d)).rejects.toThrow(/fehlgeschlagen/);
    expect(existsSync(join(d, 'LernPilot-Setup-0.7.0-beta.3.exe'))).toBe(false);
  });

  it('refuses a setup that is missing from the release', async () => {
    const s = signedFiles(manifest());
    const gh = github([
      { tag: 'v0.7.0-beta.3', files: { 'manifest-beta.json': s.bytes, 'manifest-beta.json.sig': s.sig } },
    ]);
    const offer = (await check(gh.fetch)).offer!;
    expect(offer.setup).toBeUndefined();
    await expect(downloadSetup({ repo: REPO, fetch: gh.fetch }, offer, dir())).rejects.toThrow(/fehlt im Release/);
  });
});

describe('GitHub sign-in (device flow)', () => {
  const t0 = Date.parse('2026-12-20T12:00:00Z');
  const json = (b: unknown) => new Response(JSON.stringify(b));

  it('starts, waits, finishes and renews without any client secret', async () => {
    const bodies: string[] = [];
    let polls = 0;
    const f: Fetch = async (input, init) => {
      const url = String(input);
      if (init?.body) bodies.push(String(init.body));
      if (url.endsWith('/login/device/code'))
        return json({
          device_code: 'dc',
          user_code: 'ABCD-1234',
          verification_uri: 'https://github.com/login/device',
          interval: 5,
          expires_in: 900,
        });
      if (url.endsWith('/user')) return json({ login: 'tester' });
      if (url.includes('grant_type') || String(init?.body).includes('device_code=dc'))
        return json(
          polls++ === 0
            ? { error: 'authorization_pending' }
            : { access_token: 'a1', expires_in: 28800, refresh_token: 'r1', refresh_token_expires_in: 15811200 },
        );
      return json({ access_token: 'a2', expires_in: 28800, refresh_token: 'r2', refresh_token_expires_in: 15811200 });
    };
    const start = await startDeviceLogin('Iv-test', f);
    expect(start.userCode).toBe('ABCD-1234');
    expect((await pollDeviceLogin('Iv-test', 'dc', f, t0)).state).toBe('wartet');
    const done = await pollDeviceLogin('Iv-test', 'dc', f, t0);
    expect(done).toMatchObject({ state: 'fertig', grant: { accessToken: 'a1', refreshToken: 'r1', login: 'tester' } });
    if (done.state !== 'fertig') throw new Error('unreachable');
    expect((await freshToken('Iv-test', done.grant, f, t0 + 1000)).token).toBe('a1');
    const later = await freshToken('Iv-test', done.grant, f, t0 + 8 * 3600_000);
    expect(later).toMatchObject({ token: 'a2', renewed: { refreshToken: 'r2', login: 'tester' } });
    expect(bodies.every((b) => !b.includes('client_secret'))).toBe(true);
  });

  it('reports a revoked or expired sign-in as gone', async () => {
    const grant = { accessToken: 'a', accessExpires: t0, refreshToken: 'r', refreshExpires: t0 + 1e9, connectedAt: '' };
    const revoked: Fetch = async () => json({ error: 'bad_refresh_token' });
    await expect(freshToken('Iv', grant, revoked, t0)).rejects.toBeInstanceOf(LoginGone);
    await expect(freshToken('Iv', { ...grant, refreshExpires: t0 - 1 }, revoked, t0)).rejects.toBeInstanceOf(LoginGone);
    const denied: Fetch = async () => json({ error: 'access_denied' });
    expect((await pollDeviceLogin('Iv', 'dc', denied, t0)).state).toBe('abgelehnt');
  });

  it('keeps the sign-in in its own file and forgets it on disconnect', () => {
    const home = mkdtempSync(join(tmpdir(), 'lp-login-'));
    const grant = { accessToken: 'secret-token', refreshToken: 'secret-refresh', connectedAt: 'x', login: 'tester' };
    writeGrant(home, grant, VAULT);
    expect(readGrant(home, VAULT)).toEqual(grant);
    expect(readFileSync(loginFile(home), 'utf8')).not.toContain('secret');
    // a write that was cut off (power loss) must not leave the access behind either
    writeFileSync(`${loginFile(home)}.neu`, 'secret-token');
    forgetGrant(home);
    expect(readGrant(home, VAULT)).toBeUndefined();
    expect(readdirSync(dirname(loginFile(home)))).toEqual([]);
  });

  it('asks to connect again when the protected sign-in cannot be read here', () => {
    const home = mkdtempSync(join(tmpdir(), 'lp-login-'));
    const elsewhere: Vault = {
      ...VAULT,
      unprotect: () => {
        throw new Error('exit 3');
      },
    };
    writeGrant(home, { accessToken: 'secret-token', connectedAt: 'x', login: 'tester' }, VAULT);
    expect(() => readGrant(home, elsewhere)).toThrow(LoginGone);
    expect(readLogin(home)?.login).toBe('tester');
    // tokens lying open in the file are not taken where Windows should protect them
    writeFileSync(loginFile(home), JSON.stringify({ connectedAt: 'x', tokens: { accessToken: 'offen' } }));
    expect(() => readGrant(home, VAULT)).toThrow(LoginGone);
  });

  it('stores nothing when the sign-in cannot be protected', () => {
    const home = mkdtempSync(join(tmpdir(), 'lp-login-'));
    const grant = { accessToken: 'secret-token', connectedAt: 'x' };
    const broken: Vault = {
      ...VAULT,
      protect: () => {
        throw new Error('spawn failed');
      },
    };
    expect(() => writeGrant(home, grant, broken)).toThrow(LoginNotStored);
    expect(existsSync(loginFile(home))).toBe(false);
  });

  // without Windows data protection (Docker) the file rights do it; this Windows file system has none to set
  it('without a vault: a file for the owner only, or none at all', () => {
    const home = mkdtempSync(join(tmpdir(), 'lp-login-'));
    const grant = { accessToken: 'secret-token', connectedAt: 'x' };
    if (process.platform === 'win32') {
      expect(() => writeGrant(home, grant)).toThrow(LoginNotStored);
      expect(readdirSync(dirname(loginFile(home)))).toEqual([]);
    } else {
      writeGrant(home, grant);
      expect(statSync(loginFile(home)).mode & 0o777).toBe(0o600);
      expect(readGrant(home)?.accessToken).toBe('secret-token');
    }
  });
});
