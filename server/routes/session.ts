import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  checkSession,
  createSession,
  deleteSession,
  hasPassword,
  LoginLimiter,
  SESSION_COOKIE,
  SESSION_DAYS,
  setPassword,
  verifyPassword,
} from '../auth.ts';
import { getSetting } from '../db.ts';
import { HttpError } from '../errors.ts';
import { isHttps } from '../security.ts';
import { removeSetupCode, setupCodeMatches } from '../setupCode.ts';
import { text } from '../validation.ts';
import { VERSION } from '../version.ts';

const MIN_PASSWORD_LENGTH = 8;

// bodies are unchecked JSON; text() turns anything that is not a string into undefined
type PasswordBody = { password?: unknown; code?: unknown };
type ChangePasswordBody = { current?: unknown; next?: unknown };

/** `setup`: the one-time code that the first password needs (server/setupCode.ts). */
export function registerSessionRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  setup?: { code: string; home: string },
): void {
  const limiter = new LoginLimiter();
  // the socket address only: a header (tailscale-user-login) can be set by anyone who reaches the port directly
  const clientOf = (req: FastifyRequest) => req.socket.remoteAddress ?? '';

  const startSession = (req: FastifyRequest, reply: FastifyReply) =>
    reply.setCookie(SESSION_COOKIE, createSession(db, req.headers['user-agent'] ?? ''), {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps(req),
      maxAge: SESSION_DAYS * 86400,
    });

  app.get('/api/health', async () => ({ ok: true, version: VERSION }));

  app.get('/api/session', async (req) => ({
    authenticated: checkSession(db, req.cookies[SESSION_COOKIE]),
    setupNeeded: !hasPassword(db),
    // for the web app up to 0.7.0-beta.7, which may still come from a browser's cache
    setupWithCode: !hasPassword(db),
    version: VERSION,
  }));

  app.post<{ Body: PasswordBody }>('/api/setup', async (req, reply) => {
    if (hasPassword(db)) throw new HttpError(409, 'Passwort ist bereits eingerichtet');
    // no waiting time after wrong codes: all accounts on a PC share one address, so anyone could keep the owner out,
    // and 60 bits cannot be guessed anyway
    if (!setup || !setupCodeMatches(setup.code, req.body?.code))
      throw new HttpError(403, 'Einrichtungscode falsch oder abgelaufen. Bei jedem Start gibt es einen neuen.');
    const password = text(req.body?.password) ?? '';
    if (password.length < MIN_PASSWORD_LENGTH) throw new HttpError(400, 'Mindestens 8 Zeichen');
    setPassword(db, password);
    removeSetupCode(setup.home);
    startSession(req, reply);
    return { ok: true };
  });

  app.post<{ Body: PasswordBody }>('/api/login', async (req, reply) => {
    const client = clientOf(req);
    if (limiter.blocked(client)) throw new HttpError(429, 'Zu viele Fehlversuche. Bitte 15 Minuten warten.');
    const stored = getSetting(db, 'password');
    if (!stored || !verifyPassword(text(req.body?.password) ?? '', stored)) {
      limiter.fail(client);
      throw new HttpError(401, 'Passwort falsch');
    }
    limiter.reset(client);
    startSession(req, reply);
    return { ok: true };
  });

  app.post('/api/logout', async (req, reply) => {
    deleteSession(db, req.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.post<{ Body: ChangePasswordBody }>('/api/password', async (req) => {
    const client = clientOf(req);
    if (limiter.blocked(client)) throw new HttpError(429, 'Zu viele Fehlversuche. Bitte 15 Minuten warten.');
    const current = text(req.body?.current);
    const next = text(req.body?.next);
    const stored = getSetting(db, 'password');
    if (!stored || !verifyPassword(current ?? '', stored)) {
      limiter.fail(client);
      throw new HttpError(401, 'Aktuelles Passwort falsch');
    }
    limiter.reset(client);
    if (!next || next.length < MIN_PASSWORD_LENGTH) throw new HttpError(400, 'Mindestens 8 Zeichen');
    setPassword(db, next);
    return { ok: true, message: 'Passwort geändert. Alle Geräte müssen sich neu anmelden.' };
  });
}
