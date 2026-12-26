// Where updates come from (ADR 0011): the signed channel manifests in the release repository's GitHub releases, and
// the setup they name. Nothing is trusted before verifyManifest (server/release.ts) has checked it; downloads are
// limited to GitHub hosts, a size and a time, and the setup is kept only when its size and SHA-256 match.
import { createHash } from 'node:crypto';
import { createWriteStream, rmSync, statfsSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { type Channel, channelOf, compareVersions, type Manifest, type ReleaseKey, verifyManifest } from './release.ts';

const API = 'https://api.github.com';
// release assets redirect from api.github.com to GitHub's storage hosts; anything else is refused
const HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);
const MAX_REDIRECTS = 4;
const LIST_MAX_BYTES = 2 * 1024 * 1024;
const MANIFEST_MAX_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = 20_000;
const DOWNLOAD_IDLE_MS = 60_000;
const RELEASES_LISTED = 30;

export type Fetch = typeof fetch;

export type Feed = {
  /** owner/repo of the release repository (product.json release.releaseRepository) */
  repo: string;
  /** a GitHub access token of the user, only while the repository is private; sent to api.github.com only */
  token?: string;
  fetch?: Fetch;
};

export type Asset = { id: number; name: string; size: number };
type Release = { tag_name: string; html_url: string; draft: boolean; assets: Asset[] };

/** A reason the user can act on; `offline` is quiet in the interface, the others are shown. */
export class FeedError extends Error {
  readonly kind: 'offline' | 'grenze' | 'zugang' | 'speichern' | 'ungueltig' | 'abgelaufen' | 'download';
  constructor(kind: FeedError['kind'], message: string) {
    super(message);
    this.kind = kind;
  }
}

/** GitHub's limit, 60 requests an hour for all devices behind one address; 403 alone can also mean no access. */
const overLimit = (res: Response) =>
  res.status === 429 ||
  (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after')));

/** GET with manual redirects across GitHub hosts only; the token never leaves api.github.com. */
async function request(feed: Feed, url: string, accept: string, signal: AbortSignal): Promise<Response> {
  const doFetch = feed.fetch ?? fetch;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = new URL(current);
    if (u.protocol !== 'https:' || !HOSTS.has(u.hostname))
      throw new FeedError('ungueltig', `Weiterleitung zu ${u.hostname} abgelehnt.`);
    const headers: Record<string, string> = { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' };
    if (feed.token && u.hostname === 'api.github.com') headers.Authorization = `Bearer ${feed.token}`;
    let res: Response;
    try {
      res = await doFetch(current, { headers, redirect: 'manual', signal, cache: 'no-store' });
    } catch (err) {
      if (signal.aborted) throw new FeedError('offline', 'GitHub antwortet nicht (Zeitüberschreitung).');
      throw new FeedError('offline', `GitHub nicht erreichbar (${(err as Error).message}).`);
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) throw new FeedError('ungueltig', 'Weiterleitung ohne Ziel.');
      current = new URL(next, current).toString();
      continue;
    }
    if (overLimit(res))
      throw new FeedError(
        'grenze',
        'Von diesem Internetanschluss kamen zu viele Abfragen an GitHub. Bitte in einer Stunde erneut versuchen.',
      );
    if (res.status === 401 || res.status === 403 || res.status === 404)
      throw new FeedError(
        'zugang',
        feed.token
          ? 'Kein Zugriff auf die Beta-Versionen. Ist dein GitHub-Konto noch im Beta-Team?'
          : `GitHub gibt die Versionen gerade nicht heraus (Fehler ${res.status}). Bitte später erneut versuchen.`,
      );
    if (!res.ok) throw new FeedError('offline', `GitHub antwortet mit Fehler ${res.status}.`);
    return res;
  }
  throw new FeedError('ungueltig', 'Zu viele Weiterleitungen.');
}

async function readLimited(res: Response, max: number): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > max) throw new FeedError('ungueltig', 'Antwort zu groß.');
  const chunks: Buffer[] = [];
  let size = 0;
  if (!res.body) return Buffer.alloc(0);
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > max) throw new FeedError('ungueltig', 'Antwort zu groß.');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function getBytes(feed: Feed, url: string, accept: string, max: number): Promise<Buffer> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await readLimited(await request(feed, url, accept, ctrl.signal), max);
  } finally {
    clearTimeout(timer);
  }
}

const assetUrl = (feed: Feed, a: Asset) => `${API}/repos/${feed.repo}/releases/assets/${a.id}`;

async function listReleases(feed: Feed): Promise<Release[]> {
  const body = await getBytes(
    feed,
    `${API}/repos/${feed.repo}/releases?per_page=${RELEASES_LISTED}`,
    'application/vnd.github+json',
    LIST_MAX_BYTES,
  );
  let list: unknown;
  try {
    list = JSON.parse(body.toString('utf8'));
  } catch {
    throw new FeedError('ungueltig', 'Versionsliste von GitHub ist kein gültiges JSON.');
  }
  if (!Array.isArray(list)) throw new FeedError('ungueltig', 'Versionsliste von GitHub unerwartet.');
  return list.filter(
    (r): r is Release =>
      typeof r?.tag_name === 'string' && r.draft === false && Array.isArray(r.assets) && typeof r.html_url === 'string',
  );
}

const versionOf = (r: Release) => r.tag_name.replace(/^v/, '');

/** The releases with a channel's manifest, highest version first: GitHub documents no order for its list. */
function ofChannel(releases: Release[], channel: Channel): Release[] {
  const belongs = (r: Release) => {
    try {
      return channelOf(versionOf(r)) === channel && r.assets.some((a) => a.name === `manifest-${channel}.json`);
    } catch {
      return false; // a tag that names no version
    }
  };
  return releases.filter(belongs).sort((a, b) => compareVersions(versionOf(b), versionOf(a)));
}

export type Found = {
  manifest: Manifest;
  /** the release page, for the way through the browser */
  page: string;
  /** the setup asset of the same release, when its name and size match the manifest */
  setup?: Asset;
  /** the signed bytes, kept with an offer so it can be checked again later */
  raw: { bytes: Buffer; signature: string };
};

/** Downloads and verifies one release's manifest of a channel; expiry is left to the caller. */
async function readManifest(
  o: Pick<CheckOptions, 'feed' | 'keys' | 'appId'>,
  release: Release,
  channel: Channel,
  last: number | undefined,
  now: Date,
): Promise<Found> {
  const name = `manifest-${channel}.json`;
  const file = release.assets.find((a) => a.name === name);
  const sigFile = release.assets.find((a) => a.name === `${name}.sig`);
  if (!file || !sigFile) throw new FeedError('ungueltig', `${release.tag_name}: Signatur des Manifests fehlt.`);
  const [bytes, sig] = await Promise.all([
    getBytes(o.feed, assetUrl(o.feed, file), 'application/octet-stream', MANIFEST_MAX_BYTES),
    getBytes(o.feed, assetUrl(o.feed, sigFile), 'application/octet-stream', MANIFEST_MAX_BYTES),
  ]);
  let manifest: Manifest;
  try {
    const released = Date.parse(JSON.parse(bytes.toString('utf8')).released ?? '') || 0;
    // an equal sequence is the same release seen again; expiry only matters for what is offered
    manifest = verifyManifest(bytes, sig.toString('utf8'), {
      keys: o.keys,
      appId: o.appId,
      channel,
      lastSequence: last === undefined ? undefined : last - 1,
      now: new Date(Math.min(now.getTime(), released)),
    });
  } catch (err) {
    throw new FeedError('ungueltig', `Update-Information verworfen: ${(err as Error).message}`);
  }
  // the tag chose this release, but only the manifest is signed
  if (manifest.version !== versionOf(release))
    throw new FeedError('ungueltig', `${release.tag_name}: Das Manifest gehört zu ${manifest.version}.`);
  const setup = release.assets.find((a) => a.name === manifest.windows.file && a.size === manifest.windows.size);
  return { manifest, page: release.html_url, setup, raw: { bytes, signature: sig.toString('utf8') } };
}

/** The signed release of one exact version (the installed one, for the way back), or undefined. */
export async function findVersion(
  o: Pick<CheckOptions, 'feed' | 'keys' | 'appId' | 'now'>,
  channel: Channel,
  version: string,
): Promise<Found | undefined> {
  const release = ofChannel(await listReleases(o.feed), channel).find((r) => versionOf(r) === version);
  return release && readManifest(o, release, channel, undefined, o.now ?? new Date());
}

export type CheckResult = {
  /** the newest valid manifest per channel, also when it is not newer than the installed version */
  newest: Found[];
  /** what to offer: newer than installed, from an allowed channel, highest version first */
  offer?: Found;
  /** an offer that needs an intermediate version first (minFrom) */
  blockedBy?: string;
};

export type CheckOptions = {
  feed: Feed;
  keys: ReleaseKey[];
  appId: string;
  installed: string;
  /** beta installations see beta and stable, stable ones only stable (ADR 0009) */
  channels: Channel[];
  /** the highest sequence accepted per channel; an older manifest is a replay and refused */
  lastSequence: Partial<Record<Channel, number>>;
  now?: Date;
};

/**
 * Looks for the newest signed manifest of each channel. Only the highest version that carries a channel's manifest
 * counts: when it fails a check, the channel offers nothing (no fallback to an older, possibly replayed one).
 */
export async function checkForUpdate(o: CheckOptions): Promise<CheckResult> {
  const releases = await listReleases(o.feed);
  const now = o.now ?? new Date();
  const newest: Found[] = [];
  for (const channel of o.channels) {
    const [release] = ofChannel(releases, channel);
    if (release) newest.push(await readManifest(o, release, channel, o.lastSequence[channel], now));
  }
  const newer = newest
    .filter((f) => compareVersions(f.manifest.version, o.installed) > 0)
    .sort((a, b) => compareVersions(b.manifest.version, a.manifest.version));
  const offer = newer[0];
  if (!offer) return { newest };
  if (Date.parse(offer.manifest.expires) <= now.getTime())
    throw new FeedError(
      'abgelaufen',
      `Die Freigabe von ${offer.manifest.version} galt bis ${new Date(offer.manifest.expires).toLocaleDateString('de-DE')} und ist abgelaufen. Es wurde nichts geladen oder installiert.`,
    );
  const minFrom = offer.manifest.minFrom;
  if (minFrom && compareVersions(o.installed, minFrom) < 0) return { newest, offer, blockedBy: minFrom };
  return { newest, offer };
}

/**
 * Downloads the setup named by a verified manifest into `dir`. Written as `<file>.part`, renamed only after size and
 * SHA-256 match; a broken, cut or exchanged download is deleted and reported.
 */
export async function downloadSetup(
  feed: Feed,
  found: Pick<Found, 'manifest' | 'setup'>,
  dir: string,
  onProgress?: (bytes: number, total: number) => void,
  overallTimeoutMs = 15 * 60_000,
): Promise<string> {
  const w = found.manifest.windows;
  if (!found.setup) throw new FeedError('download', `${w.file} fehlt im Release oder hat eine andere Größe.`);
  const free = statfsSync(dir);
  if (free.bavail * free.bsize < w.size * 2)
    throw new FeedError('download', 'Zu wenig freier Speicher für das Update.');
  const target = join(dir, w.file);
  const part = `${target}.part`;
  const ctrl = new AbortController();
  const overall = setTimeout(() => ctrl.abort(), overallTimeoutMs);
  let idle = setTimeout(() => ctrl.abort(), DOWNLOAD_IDLE_MS);
  const hash = createHash('sha256');
  let size = 0;
  try {
    const res = await request(feed, assetUrl(feed, found.setup), 'application/octet-stream', ctrl.signal);
    if (!res.body) throw new FeedError('download', 'Leere Antwort.');
    // pipeline: a write error (disk full) ends the download at once and closes both sides
    await pipeline(
      res.body,
      async function* (source) {
        for await (const chunk of source as AsyncIterable<Uint8Array>) {
          clearTimeout(idle);
          idle = setTimeout(() => ctrl.abort(), DOWNLOAD_IDLE_MS);
          size += chunk.length;
          if (size > w.size) throw new FeedError('download', 'Download größer als angekündigt.');
          hash.update(chunk);
          onProgress?.(size, w.size);
          yield chunk;
        }
      },
      createWriteStream(part),
    );
    if (size !== w.size) throw new FeedError('download', 'Download unvollständig.');
    if (hash.digest('hex') !== w.sha256)
      throw new FeedError('download', 'Download beschädigt: Prüfsumme stimmt nicht mit der Freigabe überein.');
    await rename(part, target);
    return target;
  } catch (err) {
    try {
      rmSync(part, { force: true });
    } catch {
      // the error that ended the download is the one to report; tidy() removes the rest at the next start
    }
    if (err instanceof FeedError) throw err;
    throw new FeedError(
      'download',
      ctrl.signal.aborted
        ? 'Download abgebrochen (keine Antwort mehr).'
        : `Download fehlgeschlagen (${(err as Error).message}).`,
    );
  } finally {
    clearTimeout(overall);
    clearTimeout(idle);
  }
}
