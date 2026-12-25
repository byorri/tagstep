// Checks a downloaded or freshly approved release folder against the keys in product.json (ADR 0009).
//   node tools/release/pruefen.mjs <Ordner> [--stand <ISO-Zeit>]   (--stand: as of that time, for old releases)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSums, verifyDetached, verifyManifest } from '../../server/release.ts';
import { readJson, sha256File } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Returns the checked manifest; throws with the reason otherwise. */
export function checkRelease(dir, product, now = new Date()) {
  const keys = product.release.keys;
  const sumsText = readFileSync(join(dir, 'SHA256SUMS'));
  verifyDetached(sumsText, readFileSync(join(dir, 'SHA256SUMS.sig'), 'utf8'), keys);
  const sums = parseSums(sumsText.toString('utf8'));
  for (const [file, sum] of sums) if (sha256File(join(dir, file)) !== sum) throw new Error(`${file}: Prüfsumme falsch.`);
  const names = readdirSync(dir).filter((f) => /^manifest-(beta|stable)\.json$/.test(f));
  if (names.length !== 1) throw new Error('Genau ein manifest-<kanal>.json erwartet.');
  const name = names[0];
  if (!sums.has(name)) throw new Error(`${name} fehlt in SHA256SUMS.`);
  const channel = name.slice(9, -5);
  const m = verifyManifest(readFileSync(join(dir, name)), readFileSync(join(dir, `${name}.sig`), 'utf8'), { keys, appId: product.appId, channel, now });
  const setup = join(dir, m.windows.file);
  if (statSync(setup).size !== m.windows.size || sha256File(setup) !== m.windows.sha256) throw new Error('Setup passt nicht zum Manifest.');
  return m;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--stand');
  try {
    const m = checkRelease(resolve(args[0] ?? '.'), readJson(join(ROOT, 'product.json')), i >= 0 ? new Date(args[i + 1]) : new Date());
    console.log(`Echt und unverändert: ${m.version} (Kanal ${m.channel}, Freigabe ${m.sequence}, gültig bis ${m.expires.slice(0, 10)})`);
    console.log(`Setup ${m.windows.file}  SHA-256 ${m.windows.sha256}${m.docker ? `\nDocker ${m.docker.image}@${m.docker.digest}` : ''}`);
  } catch (e) {
    console.error(`NICHT IN ORDNUNG: ${e.message}`);
    process.exit(1);
  }
}
