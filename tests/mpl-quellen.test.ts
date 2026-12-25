import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { noticesText } from '../tools/licenses.ts';
// @ts-expect-error plain JS module of the package tools
import * as basis from '../tools/package/basis-quellen.mjs';
// @ts-expect-error plain JS module of the package tools
import * as mpl from '../tools/package/mpl-quellen.mjs';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
    cwd,
    stdio: 'pipe',
  });

/** An upstream repository with one package folder, tagged like a release. */
function upstream(version: string) {
  const repo = mkdtempSync(join(tmpdir(), 'lp-mpl-upstream-'));
  git(repo, 'init', '-q', '-b', 'main');
  mkdirSync(join(repo, 'packages', 'core', 'src'), { recursive: true });
  writeFileSync(join(repo, 'LICENSE.txt'), 'Lizenzübersicht');
  writeFileSync(join(repo, 'packages', 'core', 'package.json'), JSON.stringify({ name: '@x/core', version }));
  writeFileSync(join(repo, 'packages', 'core', 'src', 'index.ts'), 'export const a = 1;');
  mkdirSync(join(repo, 'packages', 'andere'));
  writeFileSync(join(repo, 'packages', 'andere', 'geheim.ts'), 'nicht mitnehmen');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'release');
  git(repo, 'tag', 'v1.2.3');
  return repo;
}

describe('source of the MPL packages', () => {
  it('lizenzen.txt names the source tag and the npm archive of every MPL package, and the notice files', () => {
    const text = noticesText('.', ['@blocknote/core', '@blocknote/react', 'fastify'], 'LernPilot', '0.7.0-beta.2');
    expect(text).toContain('lernpilot-0.7.0-beta.2-mpl-quellen.tar');
    expect(text).toContain('Emojibase data'); // NOTICE.txt of @blocknote/core next to its LICENSE
    const pkgs = mpl.mplPackages(text);
    expect(pkgs.map((p: { name: string }) => p.name)).toEqual(['@blocknote/core', '@blocknote/react']);
    expect(pkgs[0]).toMatchObject({ owner: 'TypeCellOS', repo: 'BlockNote', dir: 'packages/core' });
    expect(pkgs[0].tag).toMatch(/^v\d+\.\d+\.\d+$/);
    expect(pkgs[0].url).toMatch(/^https:\/\/registry\.npmjs\.org\/@blocknote\/core\/-\/core-\d+\.\d+\.\d+\.tgz$/);
    expect(() => mpl.mplPackages(text.replace('/packages/core', '/../core'))).toThrow(/Quellcode-Adresse/);
  });

  it('takes an archive only with the SHA-512 of the lockfile', () => {
    const lock = {
      'node_modules/a': { resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz', integrity: 'sha512-QUJD' },
    };
    expect(mpl.integrityOf(lock, 'https://registry.npmjs.org/a/-/a-1.0.0.tgz')).toBe('QUJD');
    expect(() => mpl.integrityOf(lock, 'https://example.org/a-1.0.0.tgz')).toThrow(/npm-Verzeichnis/);
    expect(() => mpl.integrityOf(lock, 'https://registry.npmjs.org/b/-/b-1.0.0.tgz')).toThrow(/SHA-512/);
  });

  it('packs the source at the tag and the checked npm archive, and refuses what does not fit', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lp-mpl-root-'));
    const cache = mkdtempSync(join(tmpdir(), 'lp-mpl-cache-'));
    const data = Buffer.from('archiv');
    const url = 'https://registry.npmjs.org/@x/core/-/core-1.2.3.tgz';
    const integrity = `sha512-${createHash('sha512').update(data).digest('base64')}`;
    writeFileSync(
      join(root, 'package-lock.json'),
      JSON.stringify({ packages: { 'node_modules/@x/core': { resolved: url, integrity } } }),
    );
    mkdirSync(join(root, 'node_modules', '@x', 'core'), { recursive: true });
    writeFileSync(join(root, 'node_modules', '@x', 'core', 'LICENSE'), 'Mozilla Public License Version 2.0');
    mkdirSync(join(cache, 'npm'));
    writeFileSync(join(cache, 'npm', 'x-core-1.2.3.tgz'), data);
    const notices = [
      '='.repeat(78),
      '@x/core 1.2.3',
      'Lizenz: MPL-2.0',
      'Quellcode dieser Version: https://github.com/x/y/tree/v1.2.3/packages/core',
      `npm-Archiv dieser Version: ${url}`,
      '',
      'text',
    ].join('\n');
    const repo = upstream('1.2.3');
    const cloneUrl = () => `file://${repo.replaceAll('\\', '/')}`;
    const archive = join(root, 'mpl.tar');
    await mpl.buildMplSources({ root, version: '9.9.9', notices, archive, cache, cloneUrl });
    const list = basis.tar(['-tf', archive]).toString().split(/\r?\n/).filter(Boolean).sort();
    expect(list).toEqual([
      'mpl-quellen/',
      'mpl-quellen/LIESMICH.txt',
      'mpl-quellen/MPL-2.0.txt',
      'mpl-quellen/npm/',
      'mpl-quellen/npm/x-core-1.2.3.tgz',
      'mpl-quellen/y-v1.2.3-quellcode.tar',
    ]);
    const source = basis.tar(['-xOf', archive, 'mpl-quellen/y-v1.2.3-quellcode.tar']);
    const work = mkdtempSync(join(tmpdir(), 'lp-mpl-check-'));
    writeFileSync(join(work, 'q.tar'), source);
    const inner = basis
      .tar(['-tf', join(work, 'q.tar')])
      .toString()
      .split(/\r?\n/)
      .filter(Boolean)
      .sort();
    expect(inner).toContain('y-v1.2.3/LICENSE.txt');
    expect(inner).toContain('y-v1.2.3/packages/core/src/index.ts');
    expect(inner.some((f: string) => f.includes('andere'))).toBe(false);
    const note = basis.tar(['-xOf', archive, 'mpl-quellen/LIESMICH.txt']).toString();
    expect(note).toContain('@x/core 1.2.3');
    expect(note).toContain(integrity.slice(7));
    expect(note).toMatch(/Tag v1\.2\.3, Commit [0-9a-f]{40}/);

    // a changed cache entry is fetched again; a download that does not fit the lockfile stops the build
    writeFileSync(join(cache, 'npm', 'x-core-1.2.3.tgz'), 'anders');
    const fetched: string[] = [];
    const get = async (u: string) => {
      fetched.push(u);
      return Buffer.from('falsch');
    };
    await expect(
      mpl.buildMplSources({ root, version: '9.9.9', notices, archive, cache, get, cloneUrl }),
    ).rejects.toThrow(/SHA-512 weicht/);
    expect(fetched).toEqual([url]);
    await mpl.buildMplSources({ root, version: '9.9.9', notices, archive, cache, get: async () => data, cloneUrl });
    expect(readFileSync(join(cache, 'npm', 'x-core-1.2.3.tgz'), 'utf8')).toBe('archiv');

    // a tag whose package folder holds another version is refused
    const wrong = mkdtempSync(join(tmpdir(), 'lp-mpl-cache-'));
    const other = upstream('1.2.4');
    await expect(
      mpl.buildMplSources({
        root,
        version: '9.9.9',
        notices,
        archive,
        cache: wrong,
        cloneUrl: () => `file://${other.replaceAll('\\', '/')}`,
      }),
    ).rejects.toThrow(/erwartet @x\/core 1\.2\.3/);
  });
});
