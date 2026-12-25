// Shared helpers of the release tools (ADR 0009). Node built-ins only.
import { execFileSync } from 'node:child_process';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  scryptSync,
  sign,
} from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { keyId } from '../../server/release.ts';

export const KEYFILE_FORMAT = 'release-schluessel-1';
// scrypt cost: about 0.5 s and 128 MiB per try on a current PC, so guessing a passphrase offline stays expensive
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
export const MIN_PASSPHRASE = 16;

/** A new Ed25519 key pair; the public key as raw 32 bytes, base64. */
export function newKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
  return { privateKey, publicKey: raw, id: keyId(raw) };
}

/** Encrypts a private key with the passphrase (scrypt + AES-256-GCM); returns the key file as an object. */
export function encryptKey(privateKey, passphrase, role, cost = SCRYPT) {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Passphrase zu kurz (mindestens ${MIN_PASSPHRASE} Zeichen).`);
  const raw = Buffer.from(createPublicKey(privateKey).export({ format: 'jwk' }).x, 'base64url').toString('base64');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase.normalize('NFC'), salt, 32, cost);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const id = keyId(raw);
  cipher.setAAD(Buffer.from(`${KEYFILE_FORMAT}:${id}:${role}`));
  const data = Buffer.concat([cipher.update(privateKey.export({ format: 'der', type: 'pkcs8' })), cipher.final()]);
  return {
    format: KEYFILE_FORMAT,
    role,
    keyId: id,
    publicKey: raw,
    created: new Date().toISOString(),
    kdf: { name: 'scrypt', N: cost.N, r: cost.r, p: cost.p, salt: salt.toString('base64') },
    cipher: { name: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') },
    data: data.toString('base64'),
  };
}

/** Decrypts a key file; a wrong passphrase or any changed byte fails the GCM check. */
export function decryptKey(file, passphrase) {
  if (file?.format !== KEYFILE_FORMAT) throw new Error('Keine Schlüsseldatei dieses Formats.');
  const { N, r, p, salt } = file.kdf;
  const key = scryptSync(passphrase.normalize('NFC'), Buffer.from(salt, 'base64'), 32, { N, r, p, maxmem: SCRYPT.maxmem * 2 });
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(file.cipher.iv, 'base64'));
  decipher.setAAD(Buffer.from(`${KEYFILE_FORMAT}:${file.keyId}:${file.role}`));
  decipher.setAuthTag(Buffer.from(file.cipher.tag, 'base64'));
  let der;
  try {
    der = Buffer.concat([decipher.update(Buffer.from(file.data, 'base64')), decipher.final()]);
  } catch {
    throw new Error('Passphrase falsch oder Schlüsseldatei beschädigt.');
  }
  const privateKey = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  const raw = Buffer.from(createPublicKey(privateKey).export({ format: 'jwk' }).x, 'base64url').toString('base64');
  if (raw !== file.publicKey || keyId(raw) !== file.keyId) throw new Error('Schlüsseldatei widersprüchlich: öffentlicher Schlüssel passt nicht.');
  return privateKey;
}

/** Detached signature file content for bytes. */
export function signDetached(bytes, privateKey, id) {
  return `${JSON.stringify({ keyId: id, signature: sign(null, bytes, privateKey).toString('base64') })}\n`;
}

export const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Every file below dir with size and SHA-256, paths with forward slashes, sorted: the content list (inhalt.json). */
export function contentList(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const file = join(d, name);
      const st = statSync(file);
      if (st.isDirectory()) walk(file);
      else out.push({ path: relative(dir, file).replace(/\\/g, '/'), size: st.size, sha256: sha256File(file) });
    }
  };
  walk(dir);
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The section of CHANGELOG.md for one version (between "## [version]" and the next "## "), without the heading. */
export function changelogSection(text, version) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start < 0) return '';
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join('\n')
    .trim();
}

/** sha256sum-style lines for the given files of a folder. */
export const sumsFor = (dir, files) => files.map((f) => `${sha256File(join(dir, f))}  ${f}`).join('\n') + '\n';

export const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 64 << 20, ...opts });

/** Reads a line from the terminal without echo (for passphrases). */
export function askHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) {
      reject(new Error('Passphrase-Eingabe braucht ein Terminal (kein umgeleitetes stdin).'));
      return;
    }
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    let value = '';
    const done = (err) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      stdout.write('\n');
      if (err) reject(err);
      else resolve(value);
    };
    const onData = (buf) => {
      for (const ch of buf.toString('utf8')) {
        if (ch === '\r' || ch === '\n') return done();
        if (ch === '\u0003') return done(new Error('abgebrochen'));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

/** Reads a visible line from the terminal. */
export async function ask(question) {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
