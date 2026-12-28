import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { PRODUCT } from '../../shared/product.ts';
import { checkSession, LoginLimiter, SESSION_COOKIE } from '../auth.ts';
import { HttpError } from '../errors.ts';
import { isLocalDirect } from '../security.ts';
import { text } from '../validation.ts';

export const LINK_ROUTE = '/api/links/open';
/** Windows takes no longer address from a program */
const MAX_LENGTH = 2000;
/** the one link of the sign-in page */
const OWN_WEBSITE = new URL(PRODUCT.website).href;

/** The address in the form the browser would send it (plain ASCII, no blanks or quotes), or null if it is no web page. */
function webAddress(value: unknown): string | null {
  const url = URL.parse(text(value) ?? '');
  return url && /^https?:$/.test(url.protocol) && url.href.length <= MAX_LENGTH ? url.href : null;
}

/**
 * Links from the window of the Windows app to other sites (ADR 0020). That window is always Edge, so the starter opens
 * them with the browser chosen in Windows. The server cannot do it itself: what it starts would end together with it.
 */
export function registerLinkRoutes(app: FastifyInstance, db: DatabaseSync, openLink?: (url: string) => void): void {
  if (!openLink) return;
  const signedOut = new LoginLimiter();
  app.post<{ Body: { url?: unknown } }>(LINK_ROUTE, async (req, reply) => {
    if (!isLocalDirect(req)) throw new HttpError(403, 'Links öffnet nur der PC, auf dem Tagstep läuft');
    const url = webAddress(req.body?.url);
    // without a session anyone with an account on this PC could ask: only for the link of the sign-in page, not endlessly
    if (!checkSession(db, req.cookies[SESSION_COOKIE])) {
      if (url !== OWN_WEBSITE || signedOut.blocked('')) throw new HttpError(401, 'Bitte anmelden');
      signedOut.fail('');
    }
    if (!url) throw new HttpError(400, 'Das ist keine Adresse einer Webseite');
    openLink(url);
    return reply.code(202).send({ ok: true });
  });
}
