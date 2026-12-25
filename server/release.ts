// Signed release manifests (ADR 0009): what an update offer is, and the checks before anything is trusted.
// Only node:crypto (Ed25519, SHA-256). Used by the release tools now and by the update check in the server later.
import { createHash, createPublicKey, type KeyObject, verify } from 'node:crypto';

export type Channel = 'beta' | 'stable';
export type ReleaseKey = { id: string; role: 'release' | 'notfall'; publicKey: string };
export type Manifest = {
  format: 1;
  appId: string;
  channel: Channel;
  sequence: number;
  version: string;
  commit: string;
  schema: number;
  migration: boolean;
  released: string;
  expires: string;
  minFrom?: string;
  notes: string;
  windows: { file: string; size: number; sha256: string };
  docker?: { image: string; tag: string; digest: string };
};
export type Signature = { keyId: string; signature: string };

const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;
const HEX64 = /^[0-9a-f]{64}$/;

export function parseVersion(v: string): { core: number[]; pre: string[] } {
  const m = SEMVER.exec(v);
  if (!m) throw new Error(`Keine gültige Versionsnummer: ${v}`);
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] };
}

/** SemVer 2.0 precedence: <0 if a is older than b. Build metadata (+…) is ignored. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length; // a release ranks above its pre-releases
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn && Number(p) !== Number(q)) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

/** Which channel a version belongs to; development and other pre-releases belong to none and are never offered. */
export function channelOf(version: string): Channel | null {
  const { pre } = parseVersion(version);
  if (!pre.length) return 'stable';
  return pre.length === 2 && pre[0] === 'beta' && /^[1-9]\d*$/.test(pre[1]) ? 'beta' : null;
}

/** Key id: the first 16 hex digits of SHA-256 over the raw 32-byte public key. */
export function keyId(publicKeyBase64: string): string {
  return createHash('sha256').update(Buffer.from(publicKeyBase64, 'base64')).digest('hex').slice(0, 16);
}

export function publicKeyObject(publicKeyBase64: string): KeyObject {
  const raw = Buffer.from(publicKeyBase64, 'base64');
  if (raw.length !== 32) throw new Error('Öffentlicher Schlüssel muss 32 Byte (Ed25519) lang sein.');
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
}

export const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex');

export type VerifyOptions = {
  keys: ReleaseKey[];
  appId: string;
  channel: Channel;
  /** the newest sequence this client has accepted; an older or equal one is a replay of a stale manifest */
  lastSequence?: number;
  now?: Date;
};

/** Checks a detached signature file (keyId + Ed25519 signature) over exact bytes; returns the key that signed. */
export function verifyDetached(bytes: Buffer, signatureJson: string, keys: ReleaseKey[]): ReleaseKey {
  let sig: Signature;
  try {
    sig = JSON.parse(signatureJson) as Signature;
  } catch {
    throw new Error('Signaturdatei ist kein gültiges JSON.');
  }
  if (typeof sig?.keyId !== 'string' || typeof sig.signature !== 'string')
    throw new Error('Signaturdatei unvollständig.');
  const key = keys.find((k) => k.id === sig.keyId);
  if (!key) throw new Error(`Unbekannter Signaturschlüssel ${sig.keyId}.`);
  if (keyId(key.publicKey) !== key.id)
    throw new Error(`Eingetragener Schlüssel ${key.id} passt nicht zu seiner Kennung.`);
  if (!verify(null, bytes, publicKeyObject(key.publicKey), Buffer.from(sig.signature, 'base64')))
    throw new Error('Signatur ungültig: Die Datei wurde verändert oder nicht vom Herausgeber signiert.');
  return key;
}

/**
 * Checks a manifest and its detached signature; throws with the reason on the first failure. The signature covers
 * the exact bytes of the file, so nothing is parsed before it is verified.
 */
export function verifyManifest(bytes: Buffer, signatureJson: string, opts: VerifyOptions): Manifest {
  verifyDetached(bytes, signatureJson, opts.keys);
  let m: Manifest;
  try {
    m = JSON.parse(bytes.toString('utf8')) as Manifest;
  } catch {
    throw new Error('Manifest ist kein gültiges JSON.');
  }
  const fail = (why: string): never => {
    throw new Error(`Manifest abgelehnt: ${why}`);
  };
  if (m.format !== 1) fail(`unbekanntes Format ${String(m.format)}`);
  if (m.appId !== opts.appId) fail('gehört zu einem anderen Produkt');
  if (m.channel !== opts.channel) fail(`Kanal ${m.channel} statt ${opts.channel}`);
  if (channelOf(m.version) !== m.channel) fail(`Version ${m.version} passt nicht zum Kanal ${m.channel}`);
  if (!Number.isInteger(m.sequence) || m.sequence < 1) fail('Freigabenummer fehlt');
  if (opts.lastSequence !== undefined && m.sequence <= opts.lastSequence)
    fail(`veraltet (Freigabe ${m.sequence}, zuletzt gesehen ${opts.lastSequence})`);
  if (!/^[0-9a-f]{40}$/.test(m.commit)) fail('Commit fehlt');
  if (!Number.isInteger(m.schema) || m.schema < 1) fail('Datenformat-Version fehlt');
  if (typeof m.migration !== 'boolean') fail('Angabe zur Migration fehlt');
  const now = (opts.now ?? new Date()).getTime();
  const released = Date.parse(m.released);
  const expires = Date.parse(m.expires);
  if (!Number.isFinite(released) || !Number.isFinite(expires) || expires <= released) fail('Zeitangaben ungültig');
  if (released > now + 86_400_000) fail('Freigabedatum liegt in der Zukunft');
  if (expires <= now) fail(`abgelaufen am ${m.expires.slice(0, 10)}`);
  if (m.minFrom !== undefined) parseVersion(m.minFrom);
  if (typeof m.notes !== 'string') fail('Änderungen fehlen');
  const w = m.windows;
  if (!w || !/^[A-Za-z0-9._-]+\.exe$/.test(w.file) || !Number.isInteger(w.size) || w.size <= 0 || !HEX64.test(w.sha256))
    fail('Angaben zum Windows-Paket ungültig');
  if (m.docker && (!/^sha256:[0-9a-f]{64}$/.test(m.docker.digest) || m.docker.tag !== m.version))
    fail('Angaben zum Docker-Image ungültig');
  return m;
}

/** Parses `sha256sum` output ("<hex>  <file>"), rejecting anything else. */
export function parseSums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = /^([0-9a-f]{64}) [ *]([^/\\]+)$/.exec(line);
    if (!m) throw new Error(`Ungültige Zeile in SHA256SUMS: ${line}`);
    if (sums.has(m[2])) throw new Error(`Doppelter Eintrag in SHA256SUMS: ${m[2]}`);
    sums.set(m[2], m[1]);
  }
  return sums;
}

export type ContentEntry = { path: string; size: number; sha256: string };

/** Differences between two content lists (inhalt.json): files missing on either side or with other bytes. */
export function compareContents(a: ContentEntry[], b: ContentEntry[], ignore: string[] = []): string[] {
  const left = new Map(a.map((e) => [e.path, e]));
  const right = new Map(b.map((e) => [e.path, e]));
  const out: string[] = [];
  for (const [p, e] of left) {
    if (ignore.includes(p)) continue;
    const o = right.get(p);
    if (!o) out.push(`nur in A: ${p}`);
    else if (o.sha256 !== e.sha256) out.push(`verschieden: ${p}`);
  }
  for (const p of right.keys()) if (!left.has(p) && !ignore.includes(p)) out.push(`nur in B: ${p}`);
  return out.sort();
}
