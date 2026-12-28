import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  checkSession,
  createSession,
  deleteSession,
  guessKey,
  hasPassword,
  LoginLimiter,
  MIN_PASSWORD_LENGTH,
  SESSION_COOKIE,
  SESSION_DAYS,
  setPassword,
  verifyPassword,
} from '../auth.ts';
import type { Deployment } from '../config.ts';
import { getSetting } from '../db.ts';
import { HttpError } from '../errors.ts';
import { isHttps, isLocalDirect } from '../security.ts';
import { removeSetupCode, setupCodeMatches } from '../setupCode.ts';
import { text } from '../validation.ts';
import { VERSION } from '../version.ts';

export const RESET_WINDOW_ROUTE = '/api/password/window';

// bodies are unchecked JSON; text() turns anything that is not a string into undefined
type PasswordBody = { password?: unknown; code?: unknown };
type ChangePasswordBody = { current?: unknown; next?: unknown };

type Options = {
  deployment: Deployment;
  /** the one-time code that the first password needs (server/setupCode.ts) */
  setup?: { code: string; home: string };
  /** Windows app only: asks the starter to show its window for a new password (ADR 0018) */
  showResetWindow?: () => void;
  /** Windows app only: links to other sites go to the browser chosen in Windows (server/routes/links.ts) */
  opensLinks?: boolean;
};

export function registerSessionRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  { deployment, setup, showResetWindow, opensLinks }: Options,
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
    // the sign-in page explains where a forgotten password can be replaced
    deployment,
    resetWindow: !!showResetWindow && isLocalDirect(req),
    opensLinks: !!opensLinks && isLocalDirect(req),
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
    const stored = getSetting(db, 'password');
    const client = guessKey(clientOf(req), stored);
    if (limiter.blocked(client)) throw new HttpError(429, 'Zu viele Fehlversuche. Bitte 15 Minuten warten.');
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
    const stored = getSetting(db, 'password');
    const client = guessKey(clientOf(req), stored);
    if (limiter.blocked(client)) throw new HttpError(429, 'Zu viele Fehlversuche. Bitte 15 Minuten warten.');
    const current = text(req.body?.current);
    const next = text(req.body?.next);
    if (!stored || !verifyPassword(current ?? '', stored)) {
      limiter.fail(client);
      throw new HttpError(401, 'Aktuelles Passwort falsch');
    }
    limiter.reset(client);
    if (!next || next.length < MIN_PASSWORD_LENGTH) throw new HttpError(400, 'Mindestens 8 Zeichen');
    setPassword(db, next, 'app');
    return { ok: true, message: 'Passwort geändert. Alle Geräte müssen sich neu anmelden.' };
  });

  // No route replaces a forgotten password: that needs access to the data folder on the host (ADR 0018). This one
  // only brings up the window in which the user signed in at the PC does it.
  if (showResetWindow) {
    const calls = new LoginLimiter();
    app.post(RESET_WINDOW_ROUTE, async (req, reply) => {
      if (!isLocalDirect(req))
        throw new HttpError(403, 'Das Passwort lässt sich nur am PC zurücksetzen, auf dem Tagstep läuft');
      const client = clientOf(req);
      if (calls.blocked(client))
        throw new HttpError(
          429,
          'Das Fenster wurde zu oft angefordert. Rechtsklick auf das Tagstep-Symbol neben der Uhr, dann „Passwort zurücksetzen …“.',
        );
      calls.fail(client);
      showResetWindow();
      return reply.code(202).send({ ok: true });
    });
  }
}
