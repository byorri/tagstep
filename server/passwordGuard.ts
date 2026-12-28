// Brake against guessing the password (ADR 0022), the same one wherever the server takes it: signing in, changing it,
// restoring. The address of a request says nothing here: a program on this PC may send from any address in 127.0.0.0/8,
// and in Docker or behind a reverse proxy everyone has the same one. So a device that has signed in with the current
// password has a count of its own, and all others share one. Guessing elsewhere does not lock out a known device.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { checkSession, LoginLimiter, SESSION_COOKIE, verifyPassword } from './auth.ts';
import type { Config } from './config.ts';
import { getSetting } from './db.ts';
import { noteError } from './errorLog.ts';
import { HttpError } from './errors.ts';
import { isHttps } from './security.ts';
import { codeMatches, newSignInCode, removeCodes, writeSetupPage } from './setupCode.ts';
import { text } from './validation.ts';

export const DEVICE_COOKIE = 'lp_device';
const DEVICE_DAYS = 400; // browsers keep no cookie for longer
const MAX_FAILS = 10;
const WINDOW_MS = 15 * 60_000;
/** everyone who has not signed in with the current password yet */
const OTHERS = 'others';
const WITH_CODE = 'code';

/** One count per sign-in: the same session never leads to a second one. */
const deviceId = (sessionToken: string) => createHash('sha256').update(sessionToken).digest('hex').slice(0, 32);

/** Only valid for the password it was made with, so it proves that this device knew the current one. */
const signature = (id: string, stored: string) => createHmac('sha256', stored).update(`device ${id}`).digest('hex');

export class PasswordGuard {
  private limiter = new LoginLimiter(MAX_FAILS, WINDOW_MS);
  private code: string | null = null;
  private expiry: NodeJS.Timeout | undefined;
  private db: DatabaseSync;
  private cfg: Config;

  constructor(db: DatabaseSync, cfg: Config) {
    this.db = db;
    this.cfg = cfg;
  }

  /**
   * Whether the password is right. Throws 429 without looking at it after too many wrong ones. With `signIn` the code
   * from the data folder is accepted, the way in for a device that is not known yet while others keep guessing.
   */
  verify(req: FastifyRequest, password: unknown, signIn?: { code: unknown }): boolean {
    const stored = getSetting(this.db, 'password');
    if (!stored) return false;
    const sender = this.code && codeMatches(this.code, signIn?.code) ? WITH_CODE : this.senderOf(req, stored);
    const key = `${sender} ${stored}`; // a new password starts new counts
    if (this.limiter.blocked(key)) {
      if (signIn) this.offerCode();
      throw new HttpError(
        429,
        text(signIn?.code) && sender !== WITH_CODE
          ? 'Der Anmeldecode stimmt nicht oder gilt nicht mehr.'
          : 'Zu viele Fehlversuche. Bitte 15 Minuten warten.',
      );
    }
    // asked, checked and counted without an await in between: requests sent at once cannot get past the count
    if (!verifyPassword(text(password) ?? '', stored)) {
      this.limiter.fail(key);
      return false;
    }
    // the shared count goes on: that one of them knew the password says nothing about the others
    if (sender !== OTHERS) this.limiter.reset(key);
    return true;
  }

  /** Marks the device of this session as known. The cookie opens nothing, it only leads to a count of its own. */
  remember(req: FastifyRequest, reply: FastifyReply, sessionToken = req.cookies[SESSION_COOKIE]): void {
    const stored = getSetting(this.db, 'password');
    if (!stored || !sessionToken || this.knownDevice(req, stored)) return;
    const id = deviceId(sessionToken);
    reply.setCookie(DEVICE_COOKIE, `${id}.${signature(id, stored)}`, {
      path: '/api',
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps(req),
      maxAge: DEVICE_DAYS * 86400,
    });
  }

  close(): void {
    clearTimeout(this.expiry);
    if (this.code) removeCodes(this.cfg.home);
    this.code = null;
  }

  private knownDevice(req: FastifyRequest, stored: string): string | null {
    const [id, given] = req.cookies[DEVICE_COOKIE]?.split('.') ?? [];
    if (!id || !given) return null;
    const a = Buffer.from(signature(id, stored));
    const b = Buffer.from(given);
    return a.length === b.length && timingSafeEqual(a, b) ? id : null;
  }

  private senderOf(req: FastifyRequest, stored: string): string {
    const known = this.knownDevice(req, stored);
    if (known) return known;
    const session = req.cookies[SESSION_COOKIE];
    return session && checkSession(this.db, session) ? deviceId(session) : OTHERS;
  }

  /** Puts the code into the data folder. It goes 15 minutes after the last refused try. */
  private offerCode(): void {
    if (this.code) {
      this.expiry?.refresh();
      return;
    }
    try {
      this.code = newSignInCode(this.cfg.home);
      this.expiry = setTimeout(() => this.close(), WINDOW_MS).unref();
      // in the Windows app nobody has to type it: the starter opens its window with this page
      if (this.cfg.deployment === 'windows') writeSetupPage(this.cfg.home, this.cfg.port, this.code);
    } catch (e) {
      noteError(this.cfg.home, 'Server', e, 'Anmeldecode');
    }
  }
}
