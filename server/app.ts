// The HTTP app: security checks that apply to every request, then the routes by area (server/routes/).

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { SANDBOX_POLICY } from '../shared/playground.ts';
import { PRODUCT } from '../shared/product.ts';
import { checkSession, SESSION_COOKIE } from './auth.ts';
import { type Autostart, windowsAutostart } from './autostart.ts';
import type { Config } from './config.ts';
import { CONTROL_ROUTE, type Control, registerControlRoute } from './control.ts';
import { noteError } from './errorLog.ts';
import { MAX_FILE_BYTES } from './files.ts';
import { PasswordGuard } from './passwordGuard.ts';
import { registerDayRoutes } from './routes/days.ts';
import { registerFileRoutes } from './routes/files.ts';
import { LINK_ROUTE, registerLinkRoutes } from './routes/links.ts';
import { registerOperationRoutes } from './routes/operations.ts';
import { registerPreferenceRoutes } from './routes/preferences.ts';
import { registerReportRoutes } from './routes/report.ts';
import { registerRestoreRoutes } from './routes/restore.ts';
import { registerReviewRoutes } from './routes/review.ts';
import { RESET_WINDOW_ROUTE, registerSessionRoutes } from './routes/session.ts';
import { registerUpdateRoutes } from './routes/updates.ts';
import { registerViewRoutes } from './routes/views.ts';
import { hostAllowed, normalizeHost, sameSite } from './security.ts';
import { type UpdateDeps, type UpdateProduct, Updates } from './updates.ts';
import { ROOT, VERSION } from './version.ts';
import { windowsVault } from './windowsVault.ts';

export { VERSION } from './version.ts';

const MAX_JSON_BYTES = 8 * 1024 * 1024;
/** what someone who is not signed in may send: a password, a code or a link */
const MAX_PUBLIC_BYTES = 16 * 1024;
const UPLOAD_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'application/octet-stream',
];

/** Route patterns reachable without a session. Everything else needs one (fail closed). '/*' is the static web app (dist/). */
// the stop route checks its own token (server/control.ts); the window route takes no password (routes/session.ts)
const PUBLIC_ROUTES = new Set([
  '/api/session',
  '/api/login',
  '/api/setup',
  '/api/health',
  CONTROL_ROUTE,
  RESET_WINDOW_ROUTE,
  LINK_ROUTE, // checks the session itself
  '/',
  '/*',
]);

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

export async function buildApp(
  db: DatabaseSync,
  cfg: Config,
  opts: {
    webRoot?: string;
    logger?: boolean;
    control?: Control;
    setupCode?: string;
    showResetWindow?: () => void;
    openLink?: (url: string) => void;
    /** a test double for the starter */
    autostart?: Autostart;
    /** test doubles and the starter's channel for the update function (ADR 0011) */
    updates?: Partial<Pick<UpdateDeps, 'fetch' | 'now' | 'signalStarter' | 'installed' | 'product'>>;
  } = {},
): Promise<FastifyInstance> {
  const refusedHosts = new Set<string>();
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: MAX_JSON_BYTES, trustProxy: false });
  await app.register(cookie);
  app.addHook('onRoute', (route) => {
    if (PUBLIC_ROUTES.has(route.url)) route.bodyLimit = MAX_PUBLIC_BYTES;
  });

  app.addContentTypeParser(UPLOAD_TYPES, { parseAs: 'buffer', bodyLimit: MAX_FILE_BYTES }, (_req, body, done) =>
    done(null, body),
  );

  app.addHook('onRequest', async (req, reply) => {
    if (!hostAllowed(req.headers.host, cfg.allowedHosts)) {
      const name = normalizeHost(req.headers.host ?? '');
      // once per name: the reason a new reverse proxy or LAN address gets no page shows in the server's log
      if (!refusedHosts.has(name) && refusedHosts.size < 50) {
        refusedHosts.add(name);
        console.warn(
          `Anfrage für unbekannten Hostnamen "${name}" abgelehnt (erlauben: LERNPILOT_ALLOWED_HOSTS oder allowedHosts in config.json)`,
        );
      }
      return reply.code(421).send({ error: 'Unbekannter Hostname' });
    }
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    const writes = req.method !== 'GET' && req.method !== 'HEAD';
    if (writes && !sameSite(req.headers.origin, req.headers.host, req.headers['x-forwarded-host'])) {
      return reply.code(403).send({ error: 'Anfrage von fremder Seite abgelehnt' });
    }
    // decide by the matched route, never by the raw URL: '/%61pi/days' is routed to '/api/days/:date'
    const route = req.routeOptions.url;
    const needsAuth = route !== undefined && !PUBLIC_ROUTES.has(route);
    if (needsAuth && !checkSession(db, req.cookies[SESSION_COOKIE]))
      return reply.code(401).send({ error: 'Bitte anmelden' });
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const code = err.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500;
    if (code >= 500) noteError(cfg.home, 'Server', err, `${req.method} ${req.routeOptions.url ?? '?'}`);
    reply.code(code).send({ error: code >= 500 ? 'Interner Fehler' : err.message });
  });

  const guard = new PasswordGuard(db, cfg);
  app.addHook('onClose', async () => guard.close());
  registerSessionRoutes(app, db, guard, {
    deployment: cfg.deployment,
    setup: opts.setupCode ? { code: opts.setupCode, home: cfg.home } : undefined,
    showResetWindow: opts.showResetWindow,
    opensLinks: !!opts.openLink,
  });
  registerLinkRoutes(app, db, opts.openLink);
  registerDayRoutes(app, db);
  registerFileRoutes(app, db, cfg.home);
  registerViewRoutes(app, db);
  registerReviewRoutes(app, db);
  registerPreferenceRoutes(app, db);
  // the starter lies next to the app folder in the installed Windows app
  const starter = cfg.deployment === 'windows' ? join(ROOT, '..', `${PRODUCT.exeName}.exe`) : undefined;
  registerOperationRoutes(app, db, cfg, opts.autostart ?? (starter ? windowsAutostart(starter) : undefined));
  registerReportRoutes(app, db, cfg);
  registerRestoreRoutes(app, db, cfg, guard);
  registerControlRoute(app, opts.control);
  const updates = new Updates({
    home: cfg.home,
    deployment: cfg.deployment,
    installed: VERSION,
    // product.json is the one source; its key roles are checked when a manifest is verified (release.ts)
    product: PRODUCT as UpdateProduct,
    db,
    vault: starter ? windowsVault(starter) : undefined,
    ...opts.updates,
  });
  updates.tidy();
  updates.start();
  app.addHook('onClose', async () => updates.stop());
  registerUpdateRoutes(app, updates);

  const webRoot = opts.webRoot ?? join(ROOT, 'dist');
  if (existsSync(join(webRoot, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: webRoot,
      index: ['index.html'],
      setHeaders: (reply, path) => {
        if (path.endsWith('sandbox.html')) {
          reply.header('Content-Security-Policy', SANDBOX_POLICY);
          reply.header('X-Frame-Options', 'SAMEORIGIN');
          // the app asks for /sandbox.html?v=<hash of its content> (vite.config.ts): kept like an asset, also offline
          reply.header('Cache-Control', 'public, max-age=31536000, immutable');
          return;
        }
        reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
        if (path.endsWith('index.html') || path.endsWith('sw.js') || path.endsWith('manifest.webmanifest')) {
          reply.header('Cache-Control', 'no-cache');
        } else if (path.includes('assets')) {
          reply.header('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    });
  }
  return app;
}
