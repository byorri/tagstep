// LERNPILOT_PORT=auto (the installed Windows app, ADR 0007): one free port, chosen once and kept in config.json.
// The browser keeps offline drafts and the service worker per address, so the port must not change between starts.
import type { Server as HttpServer } from 'node:http';
import { createServer, type Server } from 'node:net';
import { updateConfig } from './config.ts';

/** Away from the installation from source (8430) and the test ports (8436–8449). */
export const AUTO_PORTS = Array.from({ length: 40 }, (_, i) => 8460 + i);

/** The PC has no IPv6: nobody else can listen on ::1 either. */
const noIPv6 = (e: NodeJS.ErrnoException) => e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT';

const isFreeAt = (port: number, address: string) =>
  new Promise<boolean>((resolve) => {
    const s = createServer();
    s.once('error', (e) => resolve(address === '::1' && noIPv6(e)));
    s.listen(port, address, () => s.close(() => resolve(true)));
  });
const isFree = async (port: number) => (await isFreeAt(port, '127.0.0.1')) && (await isFreeAt(port, '::1'));

/**
 * localhost has a second address, ::1, and browsers may try it first. If the server left it free, another account on this
 * PC could listen there and would get the owner's requests with their session (ADR 0017). So the server takes it too and
 * passes the connections on to `http`. Returns null on a PC without IPv6, throws if the address is taken.
 */
export function takeSecondAddress(http: HttpServer, port: number, address = '::1'): Promise<Server | null> {
  return new Promise((resolve, reject) => {
    // the options an HTTP server uses for its own connections
    const s = createServer({ allowHalfOpen: true, noDelay: true }, (socket) => http.emit('connection', socket));
    s.once('error', (e) => (noIPv6(e) ? resolve(null) : reject(e)));
    s.listen(port, address, () => resolve(s));
  });
}

/** The stored port if it is free, else the first free one of AUTO_PORTS, which is then stored. */
export async function choosePort(home: string, stored: number, taken?: number): Promise<number> {
  if (stored && (await isFree(stored))) return stored;
  for (const port of AUTO_PORTS) {
    if (port === stored || port === taken || !(await isFree(port))) continue;
    updateConfig(home, { port });
    return port;
  }
  throw new Error(
    `Kein freier Port zwischen ${AUTO_PORTS[0]} und ${AUTO_PORTS.at(-1)}. Bitte andere Programme beenden.`,
  );
}
