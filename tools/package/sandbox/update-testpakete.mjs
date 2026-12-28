// Builds the isolated packages for the in-app update test in Windows Sandbox (test-update.ps1):
// 0.7.0-beta.6 from its commit, with a private update channel and GitHub sign-in as in the closed beta, -beta.8 from its
// commit, -beta.10 from HEAD. All of them trust only a throwaway key made here (it lives in memory only),
// their signed update information, and broken or manipulated variants. Nothing of it is ever uploaded; a regular
// build trusts only the keys in product.json and rejects every file made here.
//   node tools/package/sandbox/update-testpakete.mjs [--ziel <Ordner>]   (default release/update-test)
// Then: LERNPILOT_RELEASE=<Ordner>/pkg node tools/package/sandbox/run.mjs --update
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keyId, verifyManifest } from '../../../server/release.ts';
import { changelogSection, sha256File, signDetached } from '../../release/lib.mjs';
import { withSpace } from '../platz.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const i = process.argv.indexOf('--ziel');
const T = resolve(i > 0 ? process.argv[i + 1] : join(ROOT, 'release', 'update-test'));
// its src/ and pkg/ are deleted below: only a folder inside release/ (ignored by Git) may be the target
const inRelease = (dir) => {
  const r = relative(join(ROOT, 'release'), dir);
  return r !== '' && !r.startsWith('..') && !isAbsolute(r);
};
if (!inRelease(T)) throw new Error(`--ziel muss ein Ordner in ${join(ROOT, 'release')} sein: ${T}`);
const PKG = join(T, 'pkg');
const SRC = join(T, 'src');
const BEFORE = '0.7.0-beta.6';
const VERSIONS = {
  [BEFORE]: '170268873601a8bef770dddd27400d005ac10d3b',
  '0.7.0-beta.8': 'ba9251fcc69e98ded0dc6064eb56c783a04b400f',
  '0.7.0-beta.10': 'stand',
};
const OLD = join(ROOT, 'release', 'b4', 'LernPilot-Setup-0.7.0-beta.3.exe'); // the published one (SHA256SUMS of v0.7.0-beta.3)

const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], shell: cmd === 'npm' });
const testKey = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
  return { privateKey, key: { id: keyId(raw), role: 'release', publicKey: raw } };
};
const KEY = testKey();
const OTHER = testKey(); // signs the "foreign key" case
if (!existsSync(OLD)) throw new Error(`fehlt: ${OLD}`);
await withSpace(3);

rmSync(PKG, { recursive: true, force: true });
rmSync(SRC, { recursive: true, force: true });
mkdirSync(PKG, { recursive: true });
copyFileSync(OLD, join(PKG, 'LernPilot-Setup-0.7.0-beta.3.exe'));

// a separate clone, so the repository itself stays as it is; the build takes only committed files
run('git', ['clone', '--quiet', '--no-hardlinks', ROOT, SRC]);
run('git', ['tag', 'stand'], SRC);
symlinkSync(join(ROOT, 'node_modules'), join(SRC, 'node_modules'), 'junction');
const cache = join(T, 'quellen-cache');
if (!existsSync(cache)) symlinkSync(join(ROOT, 'release', 'quellen-cache'), cache, 'junction');
const product = JSON.parse(readFileSync(join(SRC, 'product.json'), 'utf8'));
const notes = changelogSection(readFileSync(join(SRC, 'CHANGELOG.md'), 'utf8'), '0.7.0-beta.6');

const builds = {};
for (const [version, stand] of Object.entries(VERSIONS)) {
  run('git', ['checkout', '--quiet', stand], SRC);
  // the privacy check of today also for the older version
  run('git', ['checkout', '--quiet', 'stand', '--', 'tools/package/privacy.mjs'], SRC);
  const own = JSON.parse(readFileSync(join(SRC, 'product.json'), 'utf8'));
  own.release.keys = [KEY.key];
  // the public source left these open; the sandbox has no network, so any value plays the closed beta
  if (version === BEFORE) Object.assign(own.release, { releaseRepository: 'beispiel/privat', githubAppClientId: 'Iv-test' });
  writeFileSync(join(SRC, 'product.json'), `${JSON.stringify(own, null, 2)}\n`);
  run('npm', ['version', version, '--no-git-tag-version', '--allow-same-version'], SRC);
  const author = ['-c', 'user.name=Update-Test', '-c', 'user.email=update-test@example.invalid'];
  run('git', [...author, 'commit', '--quiet', '-am', `test: ${version} with a throwaway key (never published)`], SRC);
  const out = join(T, `build-${version}`);
  rmSync(out, { recursive: true, force: true });
  run(process.execPath, [join(SRC, 'tools', 'package', 'build.mjs'), '--out', out], SRC);
  const info = JSON.parse(readFileSync(join(out, 'release-info.json'), 'utf8'));
  copyFileSync(join(out, info.setup), join(PKG, info.setup));
  builds[version] = info;
}

const now = new Date();
function manifest(version, sequence, setupFile, fields = {}) {
  const info = builds[version] ?? builds[BEFORE];
  return {
    format: 1,
    appId: product.appId,
    channel: 'beta',
    sequence,
    version,
    commit: info.commit,
    schema: info.schema,
    migration: false,
    released: now.toISOString(),
    expires: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
    notes: `${notes}\n\n(Testversion für den Update-Test, nicht veröffentlicht.)`,
    windows: { file: setupFile.name, size: readFileSync(setupFile.path).length, sha256: sha256File(setupFile.path) },
    ...fields,
  };
}
function write(dir, m, signer = KEY) {
  mkdirSync(join(PKG, dir), { recursive: true });
  const bytes = Buffer.from(`${JSON.stringify(m, null, 2)}\n`);
  const sig = signDetached(bytes, signer.privateKey, signer.key.id);
  if (signer === KEY) verifyManifest(bytes, sig, { keys: [KEY.key], appId: product.appId, channel: 'beta', now });
  writeFileSync(join(PKG, dir, 'manifest-beta.json'), bytes);
  writeFileSync(join(PKG, dir, 'manifest-beta.json.sig'), sig);
  return bytes;
}
const setupOf = (v) => ({ name: builds[v].setup, path: join(PKG, builds[v].setup) });

// a "setup" Windows will not start (no program): stands in for one that Smart App Control blocks
mkdirSync(join(PKG, 'kaputt'), { recursive: true });
const broken = { name: builds['0.7.0-beta.8'].setup, path: join(PKG, 'kaputt', builds['0.7.0-beta.8'].setup) };
writeFileSync(broken.path, Buffer.alloc(64 * 1024, 0x2a));
write('kaputt', manifest('0.7.0-beta.8', 1, broken));
write('beta6', manifest('0.7.0-beta.6', 1, setupOf('0.7.0-beta.6')));
write('beta8', manifest('0.7.0-beta.8', 2, setupOf('0.7.0-beta.8')));
write('beta10', manifest('0.7.0-beta.10', 3, setupOf('0.7.0-beta.10')));

// manipulated: changed text under a valid signature, a changed setup, an older version, a foreign key
mkdirSync(join(PKG, 'manipuliert'), { recursive: true });
const good = readFileSync(join(PKG, 'beta8', 'manifest-beta.json'), 'utf8');
writeFileSync(join(PKG, 'manipuliert', 'manifest-beta.json'), good.replace('Testversion', 'Testversiom'));
copyFileSync(join(PKG, 'beta8', 'manifest-beta.json.sig'), join(PKG, 'manipuliert', 'manifest-beta.json.sig'));
const changed = readFileSync(setupOf('0.7.0-beta.8').path);
changed[changed.length - 1] ^= 1;
writeFileSync(join(PKG, 'manipuliert', builds['0.7.0-beta.8'].setup), changed);
write('alt', manifest('0.7.0-beta.3', 2, setupOf('0.7.0-beta.6')));
write('fremd', manifest('0.7.0-beta.8', 2, setupOf('0.7.0-beta.8')), OTHER);

writeFileSync(
  join(PKG, 'LIESMICH.txt'),
  `Nur für den Update-Test in Windows Sandbox. Schlüssel ${KEY.key.id} existierte nur während des Baus.\r\n` +
    'Diese Dateien werden nie hochgeladen; reguläre Versionen lehnen sie ab.\r\n',
);
rmdirSync(join(SRC, 'node_modules')); // only the junction: never follow it into the repository's own packages
rmSync(SRC, { recursive: true, force: true });
console.log(`fertig: ${PKG} (Testschlüssel ${KEY.key.id})`);
