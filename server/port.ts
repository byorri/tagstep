// LERNPILOT_PORT=auto (the installed Windows app, ADR 0007): one free port, chosen once and kept in config.json.
// The browser keeps offline drafts and the service worker per address, so the port must not change between starts.
import { createServer } from 'node:net';
import { updateConfig } from './config.ts';

/** Away from the installation from source (8430) and the test ports (8436–8449). */
export const AUTO_PORTS = Array.from({ length: 40 }, (_, i) => 8460 + i);

const isFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });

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
