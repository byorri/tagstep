// A simulated GitHub release repository with signed manifests, shared by the update tests (ADR 0011).
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { keyId, type Manifest, type ReleaseKey } from '../server/release.ts';
import type { Fetch } from '../server/updateFeed.ts';
import type { Vault } from '../server/windowsVault.ts';

export const NOW = new Date('2026-12-20T12:00:00Z');
export const REPO = 'org/rel';
export const API = `https://api.github.com/repos/${REPO}`;

/** A fresh test key pair; with a seed always the same one (PKCS#8 prefix of a raw Ed25519 private key). */
export function pair(seed?: number) {
  const { privateKey, publicKey } =
    seed === undefined
      ? generateKeyPairSync('ed25519')
      : (() => {
          const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, seed)]);
          const privateKey = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
          return { privateKey, publicKey: createPublicKey(privateKey) };
        })();
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x as string, 'base64url').toString('base64');
  return { privateKey, key: { id: keyId(raw), role: 'release', publicKey: raw } as ReleaseKey };
}
/** fixed, so a second process (the restart in e2e/updates.mjs) trusts what the first one stored */
export const KEY = pair(7);

/** stands in for Windows data protection: not readable in the file, given back unchanged */
export const VAULT: Vault = {
  protect: (text) => Buffer.from(text).toString('base64'),
  unprotect: (blob) => Buffer.from(blob, 'base64').toString(),
};

export const SETUP = Buffer.from('setup-bytes-0.7.0-beta.3');
export function manifest(over: Partial<Manifest> = {}): Manifest {
  return {
    format: 1,
    appId: 'APP',
    channel: 'beta',
    sequence: 3,
    version: '0.7.0-beta.3',
    commit: 'a'.repeat(40),
    schema: 2,
    migration: false,
    released: '2026-12-19T10:00:00Z',
    expires: '2027-03-19T10:00:00Z',
    notes: 'Neu:\n- Updates in der App',
    windows: {
      file: 'LernPilot-Setup-0.7.0-beta.3.exe',
      size: SETUP.length,
      sha256: createHash('sha256').update(SETUP).digest('hex'),
    },
    ...over,
  };
}
export function signedFiles(m: Manifest, privateKey = KEY.privateKey, id = KEY.key.id) {
  const bytes = Buffer.from(`${JSON.stringify(m, null, 2)}\n`);
  return { bytes, sig: JSON.stringify({ keyId: id, signature: sign(null, bytes, privateKey).toString('base64') }) };
}

export type Rel = { tag: string; files: Record<string, Buffer | string>; draft?: boolean };

/** GitHub's answer at its request limit; the documentation names both codes. */
export const limited = (status: 403 | 429) =>
  new Response('{"message":"API rate limit exceeded"}', { status, headers: { 'x-ratelimit-remaining': '0' } });

/** A fake GitHub: release list, asset API with redirect to the storage host, optional token requirement. */
export function github(releases: Rel[], opts: { token?: string; storage?: string; cut?: boolean } = {}) {
  const seen: { url: string; auth?: string }[] = [];
  let next = 1;
  const assets = new Map<number, Buffer>();
  const setups = new Set<number>();
  const listed = releases.map((r) => ({
    tag_name: r.tag,
    html_url: `https://github.com/${REPO}/releases/tag/${r.tag}`,
    draft: r.draft ?? false,
    assets: Object.entries(r.files).map(([name, body]) => {
      const id = next++;
      const buf = Buffer.from(body);
      assets.set(id, buf);
      if (name.endsWith('.exe')) setups.add(id);
      return { id, name, size: buf.length };
    }),
  }));
  const f: Fetch = async (input, init) => {
    const url = String(input);
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    seen.push({ url, auth });
    const u = new URL(url);
    if (u.hostname === 'api.github.com' && opts.token && auth !== `Bearer ${opts.token}`)
      return new Response('{"message":"Not Found"}', { status: 404 });
    if (url.startsWith(`${API}/releases?`)) return new Response(JSON.stringify(listed));
    const m = /\/releases\/assets\/(\d+)$/.exec(url);
    if (m) {
      const storage = opts.storage ?? 'release-assets.githubusercontent.com';
      return new Response(null, { status: 302, headers: { location: `https://${storage}/blob/${m[1]}?sig=x` } });
    }
    const b = /\/blob\/(\d+)/.exec(url);
    if (b) {
      const body = assets.get(Number(b[1])) ?? Buffer.alloc(0);
      // a cut connection breaks only the large setup, never the small manifests
      const cut = opts.cut && setups.has(Number(b[1]));
      return new Response(new Uint8Array(cut ? body.subarray(0, body.length - 3) : body));
    }
    return new Response('nope', { status: 500 });
  };
  return { fetch: f, seen };
}

export function release(tag: string, m: Manifest, extra: Record<string, Buffer | string> = {}): Rel {
  const s = signedFiles(m);
  return {
    tag,
    files: { 'manifest-beta.json': s.bytes, 'manifest-beta.json.sig': s.sig, [m.windows.file]: SETUP, ...extra },
  };
}
