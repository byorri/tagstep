// Source of the MPL-2.0 packages bundled into dist (ADR 0008), published next to the setup and the images, because
// MPL-2.0 3.2 asks to tell recipients of the bundle where its source is:
// - the source code form: the package folders of the upstream repository at the release tag (git archive, with the
//   repository's root files such as its licence and build configuration), each checked to carry exactly this version
// - the npm archives the bundle was built from, accepted only with the SHA-512 of package-lock.json
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { download, tar } from './basis-quellen.mjs';

const SOURCE = 'Quellcode dieser Version: ';
const NPM = 'npm-Archiv dieser Version: ';
const TREE = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/tree\/(v\d+\.\d+\.\d+)\/([\w./-]+)$/;

/** The MPL packages that lizenzen.txt lists with their source: [{ name, version, url, owner, repo, tag, dir }]. */
export function mplPackages(notices) {
  return notices
    .split(/^={78}$/m)
    .map((block) => block.trim().split(/\r?\n/))
    .filter((lines) => lines.some((l) => l.startsWith(SOURCE)))
    .map((lines) => {
      const [name, version] = lines[0].split(' ');
      const tree = lines.find((l) => l.startsWith(SOURCE)).slice(SOURCE.length).trim();
      const m = TREE.exec(tree);
      if (!m || m[4].split('/').includes('..')) throw new Error(`${name}: unerwartete Quellcode-Adresse ${tree}`);
      const url = lines.find((l) => l.startsWith(NPM))?.slice(NPM.length).trim();
      if (!url) throw new Error(`${name}: kein npm-Archiv genannt`);
      return { name, version, url, owner: m[1], repo: m[2], tag: m[3], dir: m[4] };
    });
}

/** The lockfile's SHA-512 (base64) for one archive address. */
export function integrityOf(lockPackages, url) {
  if (!url.startsWith('https://registry.npmjs.org/')) throw new Error(`${url}: keine Adresse im npm-Verzeichnis`);
  const entry = Object.values(lockPackages).find((p) => p.resolved === url);
  if (!entry?.integrity?.startsWith('sha512-')) throw new Error(`${url}: keine SHA-512-Prüfsumme in package-lock.json`);
  return entry.integrity.slice('sha512-'.length);
}

export const fileName = (p) => `${p.name.replace(/^@/, '').replace('/', '-')}-${p.version}.tgz`;

const gitRun = (args, cwd) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * Packs the given package folders of one repository at one tag. A shallow clone without file contents is kept in the
 * cache; git archive fetches only the blobs it needs. Every folder must hold the expected package in this version.
 */
function upstreamSource({ owner, repo, tag, pkgs }, { cache, out, cloneUrl, git }) {
  const dir = join(cache, 'git', `${owner}-${repo}-${tag}`);
  if (!existsSync(join(dir, '.git'))) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(cache, 'git'), { recursive: true });
    git(['clone', '--quiet', '--filter=blob:none', '--no-checkout', '--depth', '1', '--branch', tag, cloneUrl(owner, repo), dir]);
  }
  const commit = git(['rev-parse', 'HEAD^{commit}'], dir).trim();
  if (git(['rev-parse', `refs/tags/${tag}^{commit}`], dir).trim() !== commit)
    throw new Error(`${owner}/${repo}: Zwischenspeicher steht nicht auf ${tag}`);
  for (const p of pkgs) {
    const meta = JSON.parse(git(['show', `${commit}:${p.dir}/package.json`], dir));
    if (meta.name !== p.name || meta.version !== p.version)
      throw new Error(`${owner}/${repo} ${tag}:${p.dir} ist ${meta.name} ${meta.version}, erwartet ${p.name} ${p.version}`);
  }
  // the repository's own files next to the package folders: licence, workspace and build configuration
  const rootFiles = git(['ls-tree', commit], dir)
    .split(/\r?\n/)
    .filter((l) => / blob /.test(l))
    .map((l) => l.split('\t')[1]);
  const name = `${repo}-${tag}-quellcode.tar`;
  git(['archive', '--format=tar', `--prefix=${repo}-${tag}/`, '-o', join(out, name), commit, '--', ...rootFiles, ...pkgs.map((p) => p.dir)], dir);
  return { name, commit, rootFiles };
}

export async function buildMplSources({
  root,
  version,
  notices,
  archive,
  cache,
  get = download,
  git = gitRun,
  cloneUrl = (owner, repo) => `https://github.com/${owner}/${repo}.git`,
}) {
  const pkgs = mplPackages(notices);
  if (!pkgs.length) throw new Error('lizenzen.txt nennt keine MPL-Pakete mit Quellcode-Adresse');
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages;
  const stage = mkdtempSync(join(tmpdir(), 'lp-mpl-'));
  try {
    const dir = join(stage, 'mpl-quellen');
    mkdirSync(join(dir, 'npm'), { recursive: true });
    mkdirSync(join(cache, 'npm'), { recursive: true });
    const rows = [];
    const repos = new Map();
    for (const p of pkgs) {
      const key = `${p.owner}/${p.repo}@${p.tag}`;
      if (!repos.has(key)) repos.set(key, { owner: p.owner, repo: p.repo, tag: p.tag, pkgs: [] });
      repos.get(key).pkgs.push(p);
    }
    for (const r of repos.values()) {
      const src = upstreamSource(r, { cache, out: dir, cloneUrl, git });
      rows.push(
        `Quellcode: ${src.name}`,
        `  Repository: https://github.com/${r.owner}/${r.repo}, Tag ${r.tag}, Commit ${src.commit}`,
        `  Enthält: ${r.pkgs.map((p) => p.dir).join(', ')} und die Dateien im Hauptordner (${src.rootFiles.join(', ')})`,
        '',
      );
    }
    for (const p of pkgs) {
      const want = integrityOf(lock, p.url);
      const cached = join(cache, 'npm', fileName(p));
      const fits = (data) => createHash('sha512').update(data).digest('base64') === want;
      let data = existsSync(cached) ? readFileSync(cached) : null;
      if (!data || !fits(data)) {
        data = await get(p.url);
        if (!fits(data)) throw new Error(`${p.url}: SHA-512 weicht von package-lock.json ab`);
        writeFileSync(cached, data);
      }
      writeFileSync(join(dir, 'npm', fileName(p)), data);
      rows.push(
        `${p.name} ${p.version}`,
        `  Quellcode: ${p.repo}-${p.tag}-quellcode.tar, Ordner ${p.dir}`,
        `  npm-Archiv: npm/${fileName(p)} (${p.url})`,
        `  SHA-512 (Base64, wie package-lock.json): ${want}`,
      );
    }
    copyFileSync(join(root, 'node_modules', pkgs[0].name, 'LICENSE'), join(dir, 'MPL-2.0.txt'));
    const note = [
      `Quellcode der Pakete unter der Mozilla Public License 2.0 in Tagstep ${version}`,
      '',
      'Tagstep enthält diese Pakete unverändert, gebündelt und verkleinert in den Dateien unter dist/assets',
      '(Windows: im Installationsordner app\\dist\\assets, Docker: /app/dist/assets).',
      '',
      '- *-quellcode.tar: der Quellcode aus dem Repository der Entwickler, genau beim Tag der enthaltenen Version,',
      '  mit den Paketordnern und den Dateien im Hauptordner (Lizenz, Build-Konfiguration).',
      '- npm/: die Paket-Archive aus dem npm-Verzeichnis, aus denen Tagstep gebaut wurde, geprüft mit der',
      '  SHA-512-Prüfsumme aus package-lock.json von Tagstep.',
      '- MPL-2.0.txt: Wortlaut der Lizenz. Die Lizenzhinweise aller Pakete stehen unter Windows in',
      '  LIZENZEN\\Software-Dritter.txt, unter Docker in /app/dist/lizenzen.txt.',
      '',
      ...rows,
      '',
    ].join('\r\n');
    writeFileSync(join(dir, 'LIESMICH.txt'), note);
    tar(['-cf', archive, '-C', stage, 'mpl-quellen']);
    return pkgs;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
