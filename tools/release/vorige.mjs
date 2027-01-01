// Loads files of the newest published release that is older than this version, for the update tests on GitHub (ADR 0023):
//   node tools/release/vorige.mjs <folder> <setup|amd64> …
// Prints that version and nothing else. Every file is checked against the signed list of checksums, so a test starts from
// exactly what users have installed.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { channelOf, compareVersions, parseSums, sha256, verifyDetached } from '../../server/release.ts';
import { readJson } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILES = { setup: (v) => `Tagstep-Setup-${v}.exe`, amd64: (v) => `lernpilot-${v}-amd64.tar` };

/** The newest published version below the given one, from GitHub's list of releases. */
export function previousVersion(releases, version) {
  return releases
    .filter((r) => !r.draft && /^v\d/.test(r.tag_name))
    .map((r) => r.tag_name.slice(1))
    .filter((v) => channelOf(v) && compareVersions(v, version) < 0)
    .sort(compareVersions)
    .at(-1);
}

async function load(url, headers = {}) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, ...kinds] = process.argv.slice(2);
  const { release } = readJson(join(ROOT, 'product.json'));
  // the token only raises the number of requests GitHub answers
  const headers = process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
  const list = JSON.parse(
    await load(`https://api.github.com/repos/${release.releaseRepository}/releases?per_page=100`, headers),
  );
  const version = previousVersion(list, process.env.TAGSTEP_VERSION ?? readJson(join(ROOT, 'package.json')).version);
  if (!version) throw new Error('keine frühere veröffentlichte Version gefunden');
  // the address of the API also answers for a private repository (the rehearsal), with the token above
  const { assets } = list.find((r) => r.tag_name === `v${version}`);
  const asset = (name) => {
    const found = assets.find((a) => a.name === name);
    if (!found) throw new Error(`${name} fehlt im Release v${version}`);
    return load(found.url, { ...headers, Accept: 'application/octet-stream' });
  };
  const sumsText = await asset('SHA256SUMS');
  verifyDetached(sumsText, (await asset('SHA256SUMS.sig')).toString('utf8'), release.keys);
  const sums = parseSums(sumsText.toString('utf8'));
  mkdirSync(dir, { recursive: true });
  for (const kind of kinds) {
    const name = FILES[kind](version);
    const data = await asset(name);
    if (sha256(data) !== sums.get(name)) throw new Error(`${name}: Prüfsumme falsch`);
    writeFileSync(join(dir, name), data);
  }
  console.log(version);
}
