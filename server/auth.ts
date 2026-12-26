import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSetting, setSetting } from './db.ts';

export const SESSION_COOKIE = 'lp_session';
export const SESSION_DAYS = 180;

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

export function setPassword(db: DatabaseSync, pw: string): void {
  setSetting(db, 'password', hashPassword(pw));
  db.prepare('DELETE FROM sessions').run(); // a new password signs out every device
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
