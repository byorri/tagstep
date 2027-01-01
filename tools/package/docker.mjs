// Builds the Docker archives (ADR 0008; image and archive names stay after the rename, ADR 0013): node tools/package/docker.mjs --out <folder>
// From committed files only (git archive HEAD into a fresh build context), one image per platform with Docker in WSL, or
// with the Docker of a Linux machine such as the runners of GitHub (ADR 0023),
// saved as lernpilot-<version>-<arch>.tar for `docker load`. Each image's /app is copied out and privacy-checked like
// the Windows package. Appends the archives to <folder>/SHA256SUMS when that exists (written by build.mjs).
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sumsFor } from '../release/lib.mjs';
import { buildBaseSources, nodeLicence, tar } from './basis-quellen.mjs';
import { withSpace } from './platz.mjs';
import { scan } from './privacy.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const i = process.argv.indexOf('--out');
if (i < 0) throw new Error('--out <Ordner> angeben');
const OUT = resolve(process.argv[i + 1]);
const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const IMAGE = `lernpilot:${version}`;
// the newest loaded beta, the compose file's default: an update is "load the new archive, docker compose up -d"
const CHANNEL = 'lernpilot:beta';
const BASE = 'node:24-alpine'; // the Dockerfile's default
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', ...opts });
const onWindows = process.platform === 'win32';
const wsl = (...args) => (onWindows ? run('wsl.exe', ['-e', ...args]) : run(args[0], args.slice(1)));
const toWsl = (p) => (onWindows ? wsl('wslpath', '-a', p.replace(/\\/g, '/')).trim() : p);

if (run('git', ['status', '--porcelain']).trim()) throw new Error('nicht eingecheckte oder neue Dateien; erst committen');
const commit = run('git', ['rev-parse', 'HEAD']).trim();
const workOf = (id) => join(OUT, `docker-build-${id}`);
const id = await withSpace(5, (stopped) => rmSync(workOf(stopped), { recursive: true, force: true, maxRetries: 5 }));
mkdirSync(OUT, { recursive: true });
// inside the output folder, not %TEMP%: WSL must see the files (no per-app redirection of AppData)
const work = workOf(id);
const ctx = join(work, 'ctx');
mkdirSync(ctx, { recursive: true });
run('git', ['archive', '--format=tar', '-o', join(work, 'src.tar'), 'HEAD']);
// Windows' own tar there: the one of Git Bash reads C: as a remote host
tar(['-xf', join(work, 'src.tar'), '-C', ctx]);
console.log(`${IMAGE} aus ${commit.slice(0, 7)}`);

const archives = [];
// the base by digest: the licence notices and sources below must belong to exactly the packages in the image
const digest = /^Digest:\s+(sha256:[0-9a-f]{64})$/m.exec(wsl('docker', 'buildx', 'imagetools', 'inspect', BASE))?.[1];
if (!digest) throw new Error(`Digest von ${BASE} nicht ermittelt`);
const base = `${BASE}@${digest}`;
const dbs = [];
for (const arch of ['arm64', 'amd64']) {
  wsl('docker', 'pull', '-q', '--platform', `linux/${arch}`, base);
  const cid = wsl('docker', 'create', '--platform', `linux/${arch}`, base).trim();
  try {
    wsl('docker', 'cp', `${cid}:/lib/apk/db/installed`, toWsl(join(work, `apk-${arch}.txt`)));
  } finally {
    wsl('docker', 'rm', cid);
  }
  dbs.push(readFileSync(join(work, `apk-${arch}.txt`), 'utf8'));
}
// the base's own Node version, not the one of the Windows package: its licence goes into LIZENZEN/Node.js.txt
const nodeVersion = wsl('docker', 'run', '--rm', '--platform', 'linux/amd64', '--entrypoint', 'node', base, '-v').trim();
writeFileSync(join(ctx, 'tools', 'package', 'node-v24.24.0-LICENSE.txt'), await nodeLicence(nodeVersion));
console.log(`Node.js ${nodeVersion} im Basis-Abbild`);
const sources = `lernpilot-${version}-docker-quellen.tar`;
const cache = join(dirname(OUT), 'quellen-cache'); // next to the release folder: not shipped, shared by builds
mkdirSync(cache, { recursive: true });
const { pkgs } = await buildBaseSources(dbs, {
  cache,
  licenceDir: join(ctx, 'tools', 'package', 'docker-basis'),
  archive: join(OUT, sources),
  base,
});
console.log(`Basis ${base}: ${pkgs.length} Alpine-Pakete, Quellen in ${sources}`);
for (const arch of ['arm64', 'amd64']) {
  console.log(`\n== ${arch}`);
  wsl('docker', 'buildx', 'build', '--platform', `linux/${arch}`, '--build-arg', `VERSION=${version}`, '--build-arg', `REVISION=${commit}`,
    '--build-arg', `NODE_IMAGE=${base}`, '--provenance=false', '-t', IMAGE, '--load', toWsl(ctx));
  const got = wsl('docker', 'image', 'inspect', '-f', '{{.Architecture}}', IMAGE).trim();
  if (got !== arch) throw new Error(`Image hat Architektur ${got} statt ${arch}`);
  // what the image contains, checked with the same rules as the Windows package
  const look = join(work, `inhalt-${arch}`);
  mkdirSync(look);
  const cid = wsl('docker', 'create', '--platform', `linux/${arch}`, IMAGE).trim();
  try {
    wsl('docker', 'cp', `${cid}:/app`, toWsl(join(look, 'app')));
  } finally {
    wsl('docker', 'rm', cid);
  }
  renameSync(join(look, 'app', 'LIZENZEN'), join(look, 'LIZENZEN'));
  const hits = scan(look);
  if (hits.length) throw new Error(`persönliche Daten im Image (${arch}):\n${hits.slice(0, 40).join('\n')}`);
  console.log('Prüfung auf persönliche Daten: keine Treffer');
  const file = `lernpilot-${version}-${arch}.tar`;
  wsl('docker', 'tag', IMAGE, CHANNEL);
  wsl('docker', 'save', '-o', toWsl(join(OUT, file)), IMAGE, CHANNEL);
  archives.push(file);
}
// what a tester needs next to the archive; env.example without the leading dot, which Windows downloads hide
copyFileSync(join(ROOT, 'docker', 'docker-compose.yml'), join(OUT, 'docker-compose.yml'));
copyFileSync(join(ROOT, 'docker', '.env.example'), join(OUT, 'env.example'));
archives.push('docker-compose.yml', 'env.example', sources);
// the amd64 image stays loaded under the version tag (last loop step) for the local container test
rmSync(work, { recursive: true, force: true });
if (existsSync(join(OUT, 'SHA256SUMS'))) appendFileSync(join(OUT, 'SHA256SUMS'), sumsFor(OUT, archives));
console.log(`\nfertig:\n${sumsFor(OUT, archives)}`);
