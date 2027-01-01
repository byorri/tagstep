// Privacy check of a package folder (ADR 0007/0008): names of this PC and its user, Tailscale names, private
// addresses, e-mails outside third-party code, databases, archives and pictures other than the app icons.
//   node tools/package/privacy.mjs <folder>   (folder laid out like the Windows staging: app/…, LIZENZEN/…)
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' });
export const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.heic', '.svg', '.ico', '.tif', '.tiff'];
/** The only pictures the package ships: its icons, by exact path. Anything else (a photo committed by mistake) stops the build. */
const SHIPPED_ICONS = new Set(
  ['apple-touch-icon.png', 'favicon.ico', 'favicon.svg', 'icon-16.png', 'icon-32.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png'].map((f) => `app/dist/${f}`),
);
SHIPPED_ICONS.add('tagstep.ico'); // for the shortcuts

/** What the app itself is made of (outside app/node_modules). */
const OWN_FILE_EXT = new Set(['.js', '.mjs', '.ts', '.json', '.css', '.html', '.txt', '.webmanifest', '.woff', '.woff2', '.exe']);

/** Said in public on purpose: the copyright notice, the source repository and the contact address. The owner's name stands nowhere else. */
const PRODUCT = JSON.parse(readFileSync(new URL('../../product.json', import.meta.url), 'utf8'));
// whole address only: x + contact is somebody else's. Older versions, which update-testpakete.mjs builds with this check, name none.
const CONTACT = PRODUCT.contact && new RegExp(`(?<![\\w.+-])${PRODUCT.contact.replaceAll('.', '\\.')}(?![\\w-])`, 'g');
export const withoutNotice = (text) =>
  [PRODUCT.copyright, PRODUCT.release.sourceRepository, ...(CONTACT ? [CONTACT] : [])].reduce((t, said) => t.replaceAll(said, ''), text);

let known;
/** Patterns for this PC, its user and the git identity, plus Tailscale names and private addresses. */
export function patterns() {
  if (known) return known;
  // the account of a throwaway runner at GitHub names nobody, and "runner" is an ordinary word
  const account = process.env.GITHUB_ACTIONS === 'true' ? [] : [userInfo().username];
  const own = [...account, hostname(), homedir()];
  for (const key of ['user.email', 'user.name']) {
    try {
      own.push(run('git', ['config', key]).trim());
    } catch {
      // not set: nothing to look for
    }
  }
  // whole words only: a short user name can also be part of an ordinary identifier
  const words = own
    // the git name may be the publisher's, which every package states on purpose
    .filter((w) => w && w.length >= 3 && w !== PRODUCT.publisher.replace(/\.$/, ''))
    .map((w) => new RegExp(`(^|[^a-z0-9])${w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`, 'i'));
  const always = [/[a-z]:\\users\\/i, /\.tail[0-9a-f]{4,}\.ts\.net/i];
  // example addresses and e-mails of package authors are fine in third-party code, not in ours
  const ownCode = [
    /[\w.+-]+@[\w-]+\.[\w.-]+/,
    /\b100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/,
    /\b192\.168\.\d{1,3}\.\d{1,3}\b/,
  ];
  known = { words, always, ownCode };
  return known;
}

/** Hits in one text of our own (documents, templates); allow: literal example values to ignore. */
export function textHits(text, allow = []) {
  const { words, always, ownCode } = patterns();
  let rest = withoutNotice(text);
  for (const a of allow) rest = rest.replaceAll(a, '');
  return [...words, ...always, ...ownCode].filter((re) => re.test(rest)).map((re) => rest.match(re)?.[0] ?? re.source);
}

export function scan(dir) {
  const { words, always, ownCode } = patterns();
  const binary = new Set(['.exe', '.node', '.dll', '.woff', '.woff2', '.ttf', '.png', '.ico', '.webp', '.jpg', '.gif', '.wasm']);
  const forbidden = new Set(['.db', '.sqlite', '.sqlite3', '.wal', '.bak', '.zip']);
  const hits = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const file = join(d, name);
      const rel = relative(dir, file);
      const st = lstatSync(file);
      // links (npm's node_modules/.bin in the Docker image) point to files that are checked themselves
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        walk(file);
        continue;
      }
      const ext = extname(name).toLowerCase();
      // third-party packages only in the runtime folder app/node_modules, not a file merely named like it
      const dependency = /^app[\\/]node_modules[\\/]/.test(rel);
      if (forbidden.has(ext) && (!dependency || !['.zip', '.bak'].includes(ext)))
        hits.push(`${rel}: Datenbank- oder Archivdatei`);
      // own files: only the kinds the app consists of; a document or photo committed by mistake stops the build
      if (!dependency && !OWN_FILE_EXT.has(ext) && !IMAGE_EXT.includes(ext))
        hits.push(`${rel}: unerwarteter Dateityp ${ext || '(ohne Endung)'}`);
      if (IMAGE_EXT.includes(ext) && !SHIPPED_ICONS.has(rel.replace(/\\/g, '/')) && !dependency)
        hits.push(`${rel}: Bild außerhalb der App-Symbole`);
      if (binary.has(ext)) continue;
      const text = withoutNotice(readFileSync(file, 'utf8'));
      for (const w of words) if (w.test(text)) hits.push(`${rel}: enthält ${w.source}`);
      for (const re of always) if (re.test(text)) hits.push(`${rel}: ${re}`);
      const thirdParty = dependency || rel.startsWith('LIZENZEN') || rel.endsWith('lizenzen.txt') || /^app[\\/]dist[\\/]assets/.test(rel);
      if (!thirdParty) for (const re of ownCode) if (re.test(text)) hits.push(`${rel}: ${text.match(re)?.[0]}`);
    }
  };
  walk(dir);
  return hits;
}


if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const hits = scan(resolve(process.argv[2] ?? '.'));
  if (hits.length) {
    console.error(`persönliche Daten:\n${hits.slice(0, 40).join('\n')}`);
    process.exit(1);
  }
  console.log('keine Treffer');
}
