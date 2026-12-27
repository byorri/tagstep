import type { FastifyRequest } from 'fastify';

/** 'Example.org:8443' → 'example.org', '[::1]:8430' → '::1'. */
export function normalizeHost(value: string): string {
  return value
    .trim()
    .replace(/:\d+$/, '')
    .replace(/^\[|\]$/g, '')
    .toLowerCase();
}

/**
 * Host header check against DNS rebinding: only localhost, this machine's Tailscale name (*.ts.net)
 * and names listed in config.json `allowedHosts` may address the server.
 */
export function hostAllowed(host: string | undefined, extra: string[]): boolean {
  if (!host) return false;
  const name = normalizeHost(host);
  if (name === 'localhost' || name === '127.0.0.1' || name === '::1') return true;
  if (/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(name)) return true;
  return extra.map((h) => h.toLowerCase()).includes(name);
}

/**
 * CSRF guard for writes: the page that sent the request must be the app itself. Compares host names only,
 * because a proxy (Tailscale Serve on :8443) may forward the Host header without the port the browser used.
 */
export function sameSite(
  origin: string | undefined,
  host: string | undefined,
  forwardedHost?: string | string[],
): boolean {
  if (!origin) return false;
  let originHost: string;
  try {
    originHost = normalizeHost(new URL(origin).hostname);
  } catch {
    return false;
  }
  // a proxy may send a list ("a, b"); the first entry is the host the browser used
  const forwarded = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost)?.split(',')[0];
  return (
    originHost !== '' && (originHost === normalizeHost(host ?? '') || originHost === normalizeHost(forwarded ?? ''))
  );
}

export function isHttps(req: FastifyRequest): boolean {
  return req.headers['x-forwarded-proto'] === 'https' || /\.ts\.net(:\d+)?$/i.test(req.headers.host ?? '');
}

/** headers a proxy on this PC (Tailscale Serve, Caddy, Nginx …) may add; any one of them means "not direct" */
const PROXY_HEADERS = [
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'forwarded',
  'via',
  'tailscale-user-login',
];

/**
 * True only for a browser on this PC itself, not a request through a proxy on this PC. Installing updates and choosing
 * backup folders need this, on top of a session: it does not tell who is asking.
 */
export function isLocalDirect(req: FastifyRequest): boolean {
  const ip = req.socket.remoteAddress ?? '';
  const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  const host = normalizeHost(req.headers.host ?? '');
  const proxied = PROXY_HEADERS.some((h) => req.headers[h] !== undefined);
  return loopback && !proxied && (host === 'localhost' || host === '127.0.0.1');
}
