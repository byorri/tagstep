// Licence notices and complete sources of the Alpine packages in the Docker image (BusyBox, apk-tools, the GCC
// runtime and others under GPL-2.0 and LGPL-2.1). Whoever passes the image on has to give its recipients the
// licence texts and the source of exactly these versions; the archive made here goes next to the image in the same
// release (GPL-2.0 section 3). Each package's build recipe is taken at the aports commit recorded in the image, the
// upstream files are those its SHA-512 list names, each one checked.
//   node tools/package/basis-quellen.mjs --image-tar <docker save archive> [--image-tar …] --out <folder> --name <prefix>
// (for an archive already published: its sources and notices as a supplement, the archive itself stays as it is)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TAR = process.platform === 'win32' ? join(process.env.WINDIR ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
export const tar = (args, opts = {}) => execFileSync(TAR, args, { maxBuffer: 256 << 20, ...opts });
const LICENCE_FILE = /^(COPYING\d*|LICEN[CS]E|COPYRIGHT|NOTICE)([.-][^/]*)?$/i;
/** Licences whose full wording must go with the image, and how to recognise it in a licence file. */
const WORDING = [
  ['GPL-2.0', /GNU GENERAL PUBLIC LICENSE\s+Version 2, June 1991/],
  ['LGPL-2.1', /GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1, February 1999/],
];

/** The package database of an Alpine system (/lib/apk/db/installed). */
export function parseApkDb(text) {
  return text
    .trim()
    .split(/\n\n+/)
    .map((block) => {
      const f = {};
      for (const line of block.split('\n')) if (line[1] === ':' && !(line[0] in f)) f[line[0]] = line.slice(2);
      return { name: f.P, version: f.V, origin: f.o, license: f.L, commit: f.c, arch: f.A };
    })
    .filter((p) => p.name);
}

/** The package database inside a `docker save` archive (read only): the last layer that holds it wins. */
export function apkDbFromImageTar(file, workDir) {
  const manifest = JSON.parse(tar(['-xOf', file, 'manifest.json']).toString('utf8'));
  let db = null;
  const tmp = mkdtempSync(join(workDir, 'layer-'));
  try {
    for (const layer of manifest[0].Layers) {
      const path = join(tmp, 'layer.tar');
      writeFileSync(path, tar(['-xOf', file, layer]));
      try {
        db = tar(['-xOf', path, 'lib/apk/db/installed'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8') || db;
      } catch {
        // not in this layer
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  if (!db) throw new Error(`${file}: keine Alpine-Paketliste gefunden`);
  return db;
}

/** One entry per source package (origin), with the binary packages made from it. */
export function sourcePackages(pkgs) {
  const by = new Map();
  for (const p of pkgs) {
    const key = `${p.origin}@${p.commit}`;
    const s = by.get(key) ?? { origin: p.origin, commit: p.commit, version: p.version, licenses: new Set(), binaries: new Set() };
    s.licenses.add(p.license);
    s.binaries.add(p.name);
    by.set(key, s);
  }
  return [...by.values()].sort((a, b) => a.origin.localeCompare(b.origin));
}

const CURL = process.platform === 'win32' ? join(process.env.WINDIR ?? 'C:\\Windows', 'System32', 'curl.exe') : 'curl';
// curl, not fetch: GitLab answers Node's fetch with 406
export async function download(url) {
  return execFileSync(CURL, ['-fsSL', '--retry', '3', url], { maxBuffer: 512 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** The licence file of one Node.js release (v24.24.0), as in its source tree. */
export async function nodeLicence(version) {
  if (!/^v\d+\.\d+\.\d+$/.test(version)) throw new Error(`unbekannte Node-Version ${version}`);
  return download(`https://raw.githubusercontent.com/nodejs/node/${version}/LICENSE`);
}

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
/** A file of a recipe: one plain name, no folder (keys are named like alpine-devel@…-58199dcc.rsa.pub). */
const FILE_NAME = /^(?!\.)[\w.+@~-]+$/;

/** Package data from an image goes into paths and URLs: only plain names, versions and full commits. */
export function checkSource(src) {
  if (!SAFE_NAME.test(src.origin) || !SAFE_NAME.test(src.version) || !/^[0-9a-f]{40}$/.test(src.commit ?? ''))
    throw new Error(`Paketliste: unerwartete Angaben ${JSON.stringify([src.origin, src.version, src.commit])}`);
}

/**
 * The upstream files of a recipe with their SHA-512. Every line must be a checksum; a recipe that names sources
 * but no checksums stops the build, so no source can be left out unnoticed.
 */
export function recipeSums(recipe, origin) {
  const block = /^sha512sums=(["'])([\s\S]*?)\1/m.exec(recipe);
  if (!block) {
    if (/^source=(["'])\s*(?!\1)\S/m.test(recipe)) throw new Error(`${origin}: Build-Rezept nennt Quellen ohne SHA-512-Liste`);
    return [];
  }
  return block[2]
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const m = /^\s*([0-9a-f]{128})\s+(\S+)\s*$/.exec(line);
      if (!m || !FILE_NAME.test(m[2])) throw new Error(`${origin}: unerwartete Zeile in sha512sums: ${line.trim()}`);
      return { hash: m[1], file: m[2] };
    });
}

/**
 * The recipe folder of one source package from Alpine's own mirror at GitHub, as an archive like the one GitLab serves.
 * Only the files of that folder are transferred; git checks that they belong to the commit.
 */
export function recipeFromMirror(src, file, mirror = 'https://github.com/alpinelinux/aports.git') {
  const repo = mkdtempSync(join(tmpdir(), 'aports-'));
  // autocrlf: Git for Windows would otherwise change the line ends, and the checksums with them
  const git = (...args) =>
    execFileSync('git', ['-C', repo, '-c', 'core.autocrlf=false', ...args], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  try {
    git('init', '-q');
    git('remote', 'add', 'origin', mirror);
    git('fetch', '-q', '--depth=1', '--filter=tree:0', 'origin', src.commit);
    const folder = ['main', 'community'].map((r) => `${r}/${src.origin}`).find((f) => git('ls-tree', src.commit, f));
    if (folder) git('archive', '--format=tar.gz', `--prefix=aports-${src.commit}/`, '-o', resolve(file), src.commit, folder);
  } finally {
    rmSync(repo, { recursive: true, force: true, maxRetries: 5 });
  }
}

/**
 * Fetches (or takes from the cache) the aports folder of one source package, kept as the archive GitLab serves (its
 * links stay links), and every upstream file of its checksum list, then checks every listed file against its
 * SHA-512, also when it came from the cache. Returns the folder that holds both. Stops on any missing or wrong file:
 * a gap would break the licence.
 */
export async function fetchSource(src, branch, cache) {
  checkSource(src);
  const dir = join(cache, `${src.origin}-${src.version}-${src.commit}`);
  mkdirSync(dir, { recursive: true });
  const recipeArchive = join(dir, `aports-${src.origin}-${src.commit.slice(0, 12)}.tar.gz`);
  const sha512 = (data) => createHash('sha512').update(data).digest('hex');
  let recipe = null;
  let members = [];
  const read = () => {
    if (!existsSync(recipeArchive)) return;
    members = tar(['-tzf', recipeArchive]).toString('utf8').split(/\r?\n/);
    const apkbuild = members.find((m) => m.endsWith(`/${src.origin}/APKBUILD`));
    if (apkbuild) recipe = tar(['-xOzf', recipeArchive, apkbuild]).toString('utf8');
    else rmSync(recipeArchive); // not this repository
  };
  read();
  for (const repo of ['main', 'community']) {
    if (recipe) break;
    const url = `https://gitlab.alpinelinux.org/alpine/aports/-/archive/${src.commit}/aports-${src.commit}.tar.gz?path=${repo}/${src.origin}`;
    const data = await download(url).catch(() => null);
    if (data) writeFileSync(recipeArchive, data);
    read();
  }
  // their GitLab turns away some networks, the runners of GitHub among them
  if (!recipe) {
    recipeFromMirror(src, recipeArchive);
    read();
  }
  if (!recipe) throw new Error(`${src.origin}: Build-Rezept zum Commit ${src.commit} nicht gefunden`);
  for (const { hash, file } of recipeSums(recipe, src.origin)) {
    const member = members.find((m) => m.endsWith(`/${src.origin}/${file}`));
    let data;
    if (member) data = tar(['-xOzf', recipeArchive, member]);
    else {
      const path = join(dir, file);
      if (!existsSync(path)) writeFileSync(path, await download(`https://distfiles.alpinelinux.org/distfiles/${branch}/${file}`));
      data = readFileSync(path);
    }
    if (sha512(data) !== hash) throw new Error(`${src.origin}: ${file} stimmt nicht mit der Prüfsumme des Build-Rezepts überein`);
  }
  return dir;
}

/** Licence texts of one source package, from the top folder of its upstream archives. */
export function licenceFiles(dir, origin, outDir) {
  const written = new Set();
  const keep = (name, data) => {
    const target = `${origin}-${name.replace(/[^\w.-]+/g, '_').replace(/\.txt$/i, '')}.txt`;
    writeFileSync(join(outDir, target), data);
    written.add(target);
  };
  for (const f of readdirSync(dir)) {
    if (f.startsWith('aports-') || !/\.(tar(\.(gz|bz2|xz|zst))?|tgz)$/.test(f)) continue;
    const members = tar(['-tf', join(dir, f)])
      .toString('utf8')
      .split(/\r?\n/)
      .filter((m) => /^[^/]+\/[^/]+$/.test(m) && LICENCE_FILE.test(m.split('/')[1]));
    for (const m of members) keep(m.split('/')[1], tar(['-xOf', join(dir, f), m]));
  }
  return [...written];
}

/** The notice next to the licence texts, in the image and in the source archive. */
export function noticeText({ pkgs, base, sourceArchive, licenceFiles: files, wording = {} }) {
  const branch = alpineBranch(pkgs);
  const rows = pkgs
    .map((p) => `${p.name.padEnd(24)} ${p.version.padEnd(13)} ${p.license.padEnd(40)} ${p.origin} (aports ${p.commit.slice(0, 12)})`)
    .join('\r\n');
  return [
    `Basis des Docker-Abbilds: Alpine Linux ${branch}${base ? `, aus ${base}` : ''}`,
    '',
    'Diese Pakete stammen aus dem offiziellen Node.js-Abbild für Alpine, nicht von Tagstep. Sie stehen unter ihren',
    'eigenen Lizenzen (unter anderem GPL-2.0 und LGPL-2.1); Tagstep ändert sie nicht.',
    '',
    `${'Paket'.padEnd(24)} ${'Version'.padEnd(13)} ${'Lizenz'.padEnd(40)} Quellpaket`,
    rows,
    '',
    'Quellcode: Der vollständige Quellcode dieser Pakete (Build-Rezepte von Alpine zum genannten Commit und die',
    `Originalquellen, per SHA-512 geprüft) liegt in ${sourceArchive}. Die Datei wird zusammen mit dem Abbild`,
    'veröffentlicht. Fehlt sie, bitte über ein Issue anfragen.',
    '',
    `Lizenztexte der Pakete: ${files.length ? files.join(', ') : '(siehe Quellcode-Archiv)'}`,
    ...Object.entries(wording).map(([licence, file]) => `Vollständiger Wortlaut der ${licence}: ${file}`),
    '',
    'Weitere Fremdsoftware im Abbild: Node.js (LIZENZEN/Node.js.txt); npm, corepack und yarn aus dem Basis-Abbild',
    '(Lizenztexte in ihren Paketordnern unter /usr/local/lib/node_modules und /opt); die Pakete von Tagstep',
    '(/app/dist/lizenzen.txt).',
    '',
  ].join('\r\n');
}

export function alpineBranch(pkgs) {
  const v = pkgs.find((p) => p.name === 'alpine-release')?.version;
  if (!v) throw new Error('alpine-release fehlt in der Paketliste');
  return `v${v.split('.').slice(0, 2).join('.')}`;
}

/** Notices, licence texts and the source archive for the given package lists (one per platform). */
export async function buildBaseSources(dbs, { cache, licenceDir, archive, base }) {
  const pkgs = dbs.flatMap(parseApkDb);
  const unique = [...new Map(pkgs.map((p) => [`${p.name}@${p.version}@${p.commit}`, p])).values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const branch = alpineBranch(unique);
  mkdirSync(licenceDir, { recursive: true });
  const stage = mkdtempSync(join(cache, 'archiv-'));
  const files = [];
  try {
    mkdirSync(join(stage, 'quellen'));
    for (const src of sourcePackages(unique)) {
      const dir = await fetchSource(src, branch, cache);
      files.push(...licenceFiles(dir, src.origin, licenceDir));
      cpSync(dir, join(stage, 'quellen', basename(dir)), { recursive: true });
    }
    // the GPL and LGPL ask for their wording itself, not only its name: stop if a package needs one that is missing
    const wording = {};
    for (const [licence, re] of WORDING) {
      if (!unique.some((p) => p.license.includes(licence))) continue;
      const file = files.find((f) => re.test(readFileSync(join(licenceDir, f), 'utf8')));
      if (!file) throw new Error(`Wortlaut der ${licence} in keinem Lizenztext der Pakete gefunden`);
      wording[licence] = file;
    }
    const notice = noticeText({ pkgs: unique, base, sourceArchive: basename(archive), licenceFiles: files, wording });
    writeFileSync(join(licenceDir, 'LIESMICH.txt'), notice);
    writeFileSync(join(stage, 'quellen', 'LIESMICH.txt'), notice);
    cpSync(licenceDir, join(stage, 'quellen', 'Lizenztexte'), { recursive: true });
    tar(['-cf', archive, '-C', stage, 'quellen']);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  return { pkgs: unique, files };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const all = (flag) => args.flatMap((a, i) => (args[i - 1] === flag ? [a] : []));
  const out = resolve(all('--out')[0] ?? '');
  const name = all('--name')[0];
  const tars = all('--image-tar');
  if (!name || !tars.length || !all('--out').length) {
    console.error('node tools/package/basis-quellen.mjs --image-tar <archiv> [--image-tar …] --out <ordner> --name <präfix>');
    process.exit(1);
  }
  const cache = join(dirname(out), 'quellen-cache'); // next to the release folder, not in it: it is not shipped
  mkdirSync(cache, { recursive: true });
  const archive = join(out, `${name}-docker-quellen.tar`);
  // an archive already shipped with another Node licence: the right one goes with its supplement
  const node = all('--node')[0];
  const licenceDir = join(out, `${name}-docker-lizenzen`);
  if (node) {
    mkdirSync(licenceDir, { recursive: true });
    writeFileSync(join(licenceDir, `Node.js-${node}.txt`), await nodeLicence(node));
  }
  const { pkgs, files } = await buildBaseSources(tars.map((t) => apkDbFromImageTar(t, cache)), {
    cache,
    licenceDir,
    archive,
  });
  console.log(`${pkgs.length} Pakete, ${files.length} Lizenztexte, Quellen: ${archive}`);
}
