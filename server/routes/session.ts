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
import { isHttps, isLocalDirect } from '../security.ts';
import { removeSetupCode, setupCodeMatches } from '../setupCode.ts';
import { text } from '../validation.ts';
import { VERSION } from '../version.ts';

const MIN_PASSWORD_LENGTH = 8;

// bodies are unchecked JSON; text() turns anything that is not a string into undefined
type PasswordBody = { password?: unknown; code?: unknown };
type ChangePasswordBody = { current?: unknown; next?: unknown };

/** `setup`: the one-time code that lets another device set the first password (server/setupCode.ts). */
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
    setupAllowed: !hasPassword(db) && isLocalDirect(req),
    setupWithCode: !hasPassword(db) && !!setup,
    version: VERSION,
  }));

  app.post<{ Body: PasswordBody }>('/api/setup', async (req, reply) => {
    if (hasPassword(db)) throw new HttpError(409, 'Passwort ist bereits eingerichtet');
    if (!isLocalDirect(req)) {
      if (!setup) throw new HttpError(403, 'Das Passwort kann nur direkt am Server-PC (localhost) eingerichtet werden');
      const client = clientOf(req);
      if (limiter.blocked(client)) throw new HttpError(429, 'Zu viele Fehlversuche. Bitte 15 Minuten warten.');
      if (!setupCodeMatches(setup.code, req.body?.code)) {
        limiter.fail(client);
        throw new HttpError(403, 'Einrichtungscode falsch. Er steht im Protokoll des Servers (docker logs).');
      }
    }
    const password = text(req.body?.password) ?? '';
    if (password.length < MIN_PASSWORD_LENGTH) throw new HttpError(400, 'Mindestens 8 Zeichen');
    setPassword(db, password);
    if (setup) removeSetupCode(setup.home);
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
