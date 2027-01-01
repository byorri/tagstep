// Licence notices of the Docker base: the package list is read right, and every GPL package gets its source entry.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain JS module of the package tools
import * as basis from '../tools/package/basis-quellen.mjs';

const { alpineBranch, checkSource, noticeText, parseApkDb, recipeFromMirror, recipeSums, sourcePackages, tar } = basis;

const DB = `C:Q1abc=
P:busybox
V:1.38.0-r9
A:x86_64
L:GPL-2.0-only
o:busybox
c:670c4c332e98ff2e88db95867c088c82161d1cf5
F:bin

C:Q1def=
P:ssl_client
V:1.38.0-r9
L:GPL-2.0-only
o:busybox
c:670c4c332e98ff2e88db95867c088c82161d1cf5

P:alpine-release
V:3.25.1-r0
L:MIT
o:alpine-base
c:23591324c1a3658d08c79dbf8ddda4dec89627a4
`;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Basis-Abbild', () => {
  it('liest Name, Version, Lizenz, Quellpaket und Commit; Unterpakete teilen eine Quelle', () => {
    const pkgs = parseApkDb(DB);
    expect(pkgs.map((p: { name: string }) => p.name)).toEqual(['busybox', 'ssl_client', 'alpine-release']);
    expect(pkgs[0]).toMatchObject({ version: '1.38.0-r9', license: 'GPL-2.0-only', origin: 'busybox' });
    const sources = sourcePackages(pkgs);
    expect(sources.map((s: { origin: string }) => s.origin)).toEqual(['alpine-base', 'busybox']);
    expect([...sources[1].binaries]).toEqual(['busybox', 'ssl_client']);
    expect(alpineBranch(pkgs)).toBe('v3.25');
  });

  it('lehnt Paketangaben ab, die als Pfad oder Adresse gefährlich wären', () => {
    const ok = { origin: 'busybox', version: '1.38.0-r9', commit: 'a'.repeat(40) };
    expect(() => checkSource(ok)).not.toThrow();
    for (const bad of [{ origin: '../x' }, { version: '1/../../x' }, { commit: 'abc' }, { origin: '' }])
      expect(() => checkSource({ ...ok, ...bad })).toThrow(/unerwartete Angaben/);
  });

  it('liest die SHA-512-Liste streng und bricht bei Lücken ab', () => {
    const h = 'f'.repeat(128);
    expect(recipeSums(`source="a.tar.gz"\nsha512sums="\n${h}  a.tar.gz\n"`, 'x')).toEqual([
      { hash: h, file: 'a.tar.gz' },
    ]);
    expect(recipeSums(`sha512sums='${h}  b.patch'`, 'x')).toEqual([{ hash: h, file: 'b.patch' }]);
    expect(recipeSums('pkgname=alpine-base\nsource=""', 'x')).toEqual([]);
    expect(() => recipeSums('source="a.tar.gz"', 'x')).toThrow(/ohne SHA-512-Liste/);
    expect(() => recipeSums(`sha512sums="${h}  ../a"`, 'x')).toThrow(/unerwartete Zeile/);
    expect(() => recipeSums('sha512sums="abc  a.tar.gz"', 'x')).toThrow(/unerwartete Zeile/);
  });

  it('nennt im Hinweis jedes Paket mit Lizenz und das Quellcode-Archiv', () => {
    const text = noticeText({
      pkgs: parseApkDb(DB),
      base: 'node:24-alpine@sha256:00',
      sourceArchive: 'x-docker-quellen.tar',
      licenceFiles: ['busybox-LICENSE.txt'],
      wording: { 'GPL-2.0': 'busybox-LICENSE.txt' },
    });
    expect(text).toContain('Wortlaut der GPL-2.0: busybox-LICENSE.txt');
    for (const s of ['busybox', 'ssl_client', 'GPL-2.0-only', 'x-docker-quellen.tar', 'node:24-alpine@sha256:00'])
      expect(text).toContain(s);
  });

  it('holt vom Git-Spiegel nur den Ordner des Pakets, aus genau dem genannten Commit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lernpilot-spiegel-'));
    const mirror = join(dir, 'aports');
    const url = `file://${mirror.replaceAll('\\', '/')}`;
    const put = (file: string, text: string) => {
      mkdirSync(join(mirror, file, '..'), { recursive: true });
      writeFileSync(join(mirror, file), text);
    };
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', mirror, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
        encoding: 'utf8',
      }).trim();
    put('main/busybox/APKBUILD', 'pkgver=1\n');
    put('community/anderes/APKBUILD', 'pkgver=1\n');
    git('init', '-q');
    git('config', 'uploadpack.allowFilter', 'true');
    git('config', 'uploadpack.allowAnySHA1InWant', 'true');
    git('config', 'core.autocrlf', 'false');
    git('add', '.');
    git('commit', '-qm', 'eins');
    const commit = git('rev-parse', 'HEAD');
    put('main/busybox/APKBUILD', 'pkgver=2\n');
    git('commit', '-qam', 'zwei');

    vi.stubEnv('GIT_ALLOW_PROTOCOL', 'file'); // git loads missing files of a partial clone over the network only
    const file = join(dir, 'busybox.tar.gz');
    recipeFromMirror({ origin: 'busybox', commit }, file, url);
    const recipe = `aports-${commit}/main/busybox/APKBUILD`;
    const files = tar(['-tzf', file]).toString().trim().split(/\r?\n/);
    expect(files.filter((f: string) => !f.endsWith('/'))).toEqual([recipe]);
    expect(tar(['-xOzf', file, recipe]).toString()).toBe('pkgver=1\n');

    const none = join(dir, 'fehlt.tar.gz');
    recipeFromMirror({ origin: 'fehlt', commit }, none, url);
    expect(existsSync(none)).toBe(false);
  });
});
