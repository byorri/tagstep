// Optional GitHub sign-in for the update check while the release repository is private (ADR 0011): OAuth device flow
// of the project's GitHub App. Only the public client id is built in; no secret exists, the user signs in on
// github.com and enters a short code. The token can read what the app may read (Contents, read-only, installed on the
// release repository only) and the user may read; nothing else.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Fetch } from './updateFeed.ts';
import type { Vault } from './windowsVault.ts';

const DEVICE_CODE_URL = 'https://github.com/login/device/code';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const USER_URL = 'https://api.github.com/user';
const TIMEOUT_MS = 20_000;
// renew a little early, a check must not start with a token that expires on the way
const EXPIRY_MARGIN_MS = 5 * 60_000;

export type Grant = {
  accessToken: string;
  /** epoch ms; absent for tokens that do not expire */
  accessExpires?: number;
  refreshToken?: string;
  refreshExpires?: number;
  login?: string;
  connectedAt: string;
};

export type DeviceStart = {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  interval: number;
  expiresIn: number;
};
export type Poll =
  { state: 'wartet'; interval?: number } | { state: 'fertig'; grant: Grant } | { state: 'abgelaufen' | 'abgelehnt' };

/** The sign-in can no longer be used (revoked, refresh token expired, app removed): connect again. */
export class LoginGone extends Error {}

async function post(fetchImpl: Fetch, url: string, form: Record<string, string>): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      redirect: 'error',
      signal: ctrl.signal,
    });
    const text = await res.text();
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(`GitHub antwortet unerwartet (${res.status}).`);
    }
  } finally {
    clearTimeout(timer);
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function grantFrom(body: Record<string, unknown>, now: number, login?: string): Grant {
  const accessToken = str(body.access_token);
  if (!accessToken) throw new Error('GitHub hat keinen Zugang ausgestellt.');
  const expiresIn = num(body.expires_in);
  const refreshIn = num(body.refresh_token_expires_in);
  return {
    accessToken,
    accessExpires: expiresIn ? now + expiresIn * 1000 : undefined,
    refreshToken: str(body.refresh_token),
    refreshExpires: refreshIn ? now + refreshIn * 1000 : undefined,
    login,
    connectedAt: new Date(now).toISOString(),
  };
}

export async function startDeviceLogin(clientId: string, fetchImpl: Fetch = fetch): Promise<DeviceStart> {
  const b = await post(fetchImpl, DEVICE_CODE_URL, { client_id: clientId });
  const deviceCode = str(b.device_code);
  const userCode = str(b.user_code);
  const uri = str(b.verification_uri);
  if (!deviceCode || !userCode || uri !== 'https://github.com/login/device')
    throw new Error(
      b.error === 'device_flow_disabled'
        ? 'Die Anmeldung per Code ist bei der GitHub App nicht eingeschaltet.'
        : 'GitHub hat die Anmeldung nicht gestartet.',
    );
  return {
    deviceCode,
    userCode,
    verificationUri: uri,
    interval: num(b.interval) ?? 5,
    expiresIn: num(b.expires_in) ?? 900,
  };
}

/** One poll; the caller waits `interval` seconds between polls (GitHub answers slow_down otherwise). */
export async function pollDeviceLogin(
  clientId: string,
  deviceCode: string,
  fetchImpl: Fetch = fetch,
  now = Date.now(),
): Promise<Poll> {
  const b = await post(fetchImpl, TOKEN_URL, {
    client_id: clientId,
    device_code: deviceCode,
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
  });
  switch (b.error) {
    case undefined:
      break;
    case 'authorization_pending':
      return { state: 'wartet' };
    case 'slow_down':
      return { state: 'wartet', interval: num(b.interval) };
    case 'expired_token':
      return { state: 'abgelaufen' };
    case 'access_denied':
      return { state: 'abgelehnt' };
    default:
      throw new Error(`GitHub-Anmeldung fehlgeschlagen (${String(b.error)}).`);
  }
  const grant = grantFrom(b, now);
  grant.login = await whoAmI(grant.accessToken, fetchImpl).catch(() => undefined);
  return { state: 'fertig', grant };
}

/** The GitHub login name, shown so the user sees which account is connected. */
async function whoAmI(token: string, fetchImpl: Fetch): Promise<string | undefined> {
  const res = await fetchImpl(USER_URL, {
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return undefined;
  return str(((await res.json()) as Record<string, unknown>).login);
}

/** A usable access token, renewed with the refresh token when due (device-flow tokens renew without a secret). */
export async function freshToken(
  clientId: string,
  grant: Grant,
  fetchImpl: Fetch = fetch,
  now = Date.now(),
): Promise<{ token: string; renewed?: Grant }> {
  if (!grant.accessExpires || grant.accessExpires - EXPIRY_MARGIN_MS > now) return { token: grant.accessToken };
  if (!grant.refreshToken || (grant.refreshExpires && grant.refreshExpires <= now))
    throw new LoginGone('Die GitHub-Anmeldung ist abgelaufen. Bitte neu verbinden.');
  const b = await post(fetchImpl, TOKEN_URL, {
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: grant.refreshToken,
  });
  if (
    b.error === 'bad_refresh_token' ||
    b.error === 'unauthorized_client' ||
    b.error === 'incorrect_client_credentials'
  )
    throw new LoginGone('Die GitHub-Anmeldung gilt nicht mehr. Bitte neu verbinden.');
  if (b.error) throw new Error(`GitHub-Anmeldung konnte nicht erneuert werden (${String(b.error)}).`);
  const renewed = { ...grantFrom(b, now, grant.login), connectedAt: grant.connectedAt };
  return { token: renewed.accessToken, renewed };
}

/** The sign-in could not be stored safely; it is then not stored at all. */
export class LoginNotStored extends Error {}

type Tokens = Pick<Grant, 'accessToken' | 'refreshToken'>;
/** The file: when and as whom is readable; the tokens are protected by Windows, or by file rights elsewhere (Docker). */
type Stored = Omit<Grant, keyof Tokens> & { protected?: string; tokens?: Tokens };

/** Its own file in the data folder, outside the database, so it is in no snapshot, backup file, export or restore. */
export function loginFile(home: string): string {
  return join(home, 'updates', 'github-anmeldung.json');
}

/** Who is connected since when, without touching the tokens. */
export function readLogin(home: string): Stored | undefined {
  const file = loginFile(home);
  if (!existsSync(file)) return undefined;
  try {
    const s = JSON.parse(readFileSync(file, 'utf8')) as Stored;
    return s.protected || s.tokens ? s : undefined;
  } catch {
    return undefined;
  }
}

export function readGrant(home: string, vault?: Vault): Grant | undefined {
  const s = readLogin(home);
  if (!s) return undefined;
  const { protected: blob, tokens, ...rest } = s;
  try {
    // with a vault, tokens lying open in the file are not used
    const t = vault ? (JSON.parse(vault.unprotect(blob ?? '')) as Tokens) : tokens;
    if (typeof t?.accessToken === 'string') return { ...rest, ...t };
  } catch {
    // another Windows user or PC (a copied data folder): Windows does not give it back
  }
  throw new LoginGone('Der gespeicherte GitHub-Zugang ist hier nicht lesbar. Bitte neu verbinden.');
}

export function writeGrant(home: string, grant: Grant, vault?: Vault): void {
  const { accessToken, refreshToken, ...rest } = grant;
  const tokens: Tokens = { accessToken, refreshToken };
  let stored: Stored;
  try {
    stored = vault ? { ...rest, protected: vault.protect(JSON.stringify(tokens)) } : { ...rest, tokens };
  } catch {
    throw new LoginNotStored('Windows konnte den GitHub-Zugang nicht schützen. Er wurde nicht gespeichert.');
  }
  const file = loginFile(home);
  const tmp = `${file}.neu`;
  mkdirSync(dirname(file), { recursive: true });
  // the mode counts only for a new file, and it is checked before a token is in it
  rmSync(tmp, { force: true });
  writeFileSync(tmp, '', { mode: 0o600 });
  if (!vault && (statSync(tmp).mode & 0o077) !== 0) {
    rmSync(tmp, { force: true });
    throw new LoginNotStored(
      'Im Datenordner lassen sich keine Dateirechte setzen. Der GitHub-Zugang wurde deshalb nicht gespeichert.',
    );
  }
  writeFileSync(tmp, JSON.stringify(stored));
  renameSync(tmp, file);
}

/** Disconnect on this device: the file goes. Revoking the app on github.com is the user's second, optional step. */
export function forgetGrant(home: string): void {
  // .neu: left behind when writeGrant was cut off
  for (const f of [loginFile(home), `${loginFile(home)}.neu`]) rmSync(f, { force: true });
}
