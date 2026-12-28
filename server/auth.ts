import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSetting, setSetting } from './db.ts';

export const SESSION_COOKIE = 'lp_session';
export const SESSION_DAYS = 180;
export const MIN_PASSWORD_LENGTH = 8;

/** Where a password was set: at the first setup, in the app with the old one, or on the host without it (ADR 0018). */
export type PasswordOrigin = 'einrichtung' | 'app' | 'rechner';

export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, n, saltB64, hashB64] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = scryptSync(pw, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(n), r: 8, p: 1 });
  return timingSafeEqual(expected, actual);
}

export function hasPassword(db: DatabaseSync): boolean {
  return !!getSetting(db, 'password');
}

/**
 * When and where the password was set stands behind the hash in the same value: older versions read only the first
 * four parts, and a restore that keeps the password keeps this with it.
 */
export function setPassword(db: DatabaseSync, pw: string, origin: PasswordOrigin = 'einrichtung'): void {
  setSetting(db, 'password', `${hashPassword(pw)}$${new Date().toISOString()}$${origin}`);
  db.prepare('DELETE FROM sessions').run(); // a new password signs out every device
}

/** null for a password set before this was recorded */
export function passwordChange(db: DatabaseSync): { at: string; origin: PasswordOrigin } | null {
  const [, , , , at, origin] = getSetting(db, 'password')?.split('$') ?? [];
  return at && origin ? { at, origin: origin as PasswordOrigin } : null;
}

const tokenHash = (t: string) => createHash('sha256').update(t).digest('hex');

export function createSession(db: DatabaseSync, agent: string): string {
  const token = randomBytes(32).toString('base64url');
  const t = new Date().toISOString();
  db.prepare('INSERT INTO sessions (token_hash, created_at, last_seen, agent) VALUES (?, ?, ?, ?)').run(
    tokenHash(token),
    t,
    t,
    agent.slice(0, 200),
  );
  return token;
}

export function checkSession(db: DatabaseSync, token: string | undefined): boolean {
  if (!token) return false;
  const h = tokenHash(token);
  const r = db.prepare('SELECT last_seen FROM sessions WHERE token_hash = ?').get(h) as
    | { last_seen: string }
    | undefined;
  if (!r) return false;
  if (Date.now() - Date.parse(r.last_seen) > SESSION_DAYS * 86_400_000) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(h);
    return false;
  }
  // refresh at most hourly: the session stays valid while the device is in use
  if (Date.now() - Date.parse(r.last_seen) > 3_600_000)
    db.prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?').run(new Date().toISOString(), h);
  return true;
}

export function deleteSession(db: DatabaseSync, token: string | undefined): void {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
}

/**
 * Whom an address belongs to. A program on this PC may send from any address in 127.0.0.0/8, a device with IPv6 from
 * any in its /64 network, so each of these counts as one sender. Counting single addresses would let them guess on.
 */
export function senderOf(address = ''): string {
  const ip = address.toLowerCase().replace(/^::ffff:(?=[\d.]+$)/, '');
  if (ip === '::1' || ip.startsWith('127.')) return 'local';
  if (!ip.includes(':')) return ip;
  const [left, right] = ip.split('::').map((part) => part.split(':').filter(Boolean));
  const gap = right ? Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0') : [];
  return [...left, ...gap, ...(right ?? [])].slice(0, 4).join(':');
}

/** Who is counted against password guessing: a sender, per password. A new password starts a new count. */
export const guessKey = (address: string | undefined, stored: string | undefined) =>
  `${senderOf(address)} ${stored ?? ''}`;

/** Simple in-memory brake: against password guessing, and for the bug report. */
export class LoginLimiter {
  private fails = new Map<string, number[]>();
  private max: number;
  private windowMs: number;
  constructor(max = 10, windowMs = 15 * 60_000) {
    this.max = max;
    this.windowMs = windowMs;
  }
  blocked(key: string): boolean {
    const now = Date.now();
    const list = (this.fails.get(key) ?? []).filter((t) => now - t < this.windowMs);
    this.fails.set(key, list);
    return list.length >= this.max;
  }
  fail(key: string): void {
    this.fails.set(key, [...(this.fails.get(key) ?? []), Date.now()]);
  }
  reset(key: string): void {
    this.fails.delete(key);
  }
}
