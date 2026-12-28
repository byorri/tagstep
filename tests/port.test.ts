// localhost is 127.0.0.1 and ::1. Both belong to the server, so that no other account on the PC can take the second one.

import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { choosePort, takeSecondAddress } from '../server/port.ts';

const open: { close: () => unknown }[] = [];
afterEach(() => {
  for (const s of open.splice(0)) s.close();
});
const listen = (address: string, port = 0) =>
  new Promise<Server>((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(port, address, () => resolve(s));
    open.push(s);
  });
const portOf = (s: Server) => (s.address() as { port: number }).port;
const hasIPv6 = await listen('::1').then(
  () => true,
  () => false,
);

// 127.0.0.2 stands in for ::1, which containers often lack
describe('zweite Adresse von localhost', () => {
  const second = '127.0.0.2';
  it('beantwortet dieselben Anfragen wie die erste', async () => {
    const http = createHttpServer((req, res) => res.end(`${req.url === '/api/health'} ${req.socket.remoteAddress}`));
    const s = await takeSecondAddress(http, 0, second);
    if (!s) throw new Error('nicht belegt');
    open.push(s);
    const r = await fetch(`http://${second}:${portOf(s)}/api/health`);
    expect(await r.text()).toMatch(/^true 127\.0\.0\./);
    // idle connections of the browser do not hold up the end of the server
    const closed = new Promise((resolve) => s.close(resolve));
    http.closeIdleConnections();
    await closed;
  });
  it('ist sie belegt, startet der Server dort nicht', async () => {
    const other = await listen(second);
    await expect(takeSecondAddress(createHttpServer(), portOf(other), second)).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
  });
  it.skipIf(!hasIPv6)('ein Port, den ein anderes Programm nur auf ::1 belegt, wird nicht gewählt', async () => {
    const other = await listen('::1');
    const home = mkdtempSync(join(tmpdir(), 'lernpilot-port-'));
    expect(await choosePort(home, portOf(other))).not.toBe(portOf(other));
  });
  it.skipIf(!hasIPv6)('der laufende Server antwortet auf beiden und gibt beide wieder frei', async () => {
    const child = spawn(process.execPath, ['server/main.ts'], {
      env: { ...process.env, LERNPILOT_HOME: mkdtempSync(join(tmpdir(), 'lernpilot-port-')), LERNPILOT_PORT: 'auto' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    try {
      const port = await new Promise<number>((resolve) =>
        child.stdout.on('data', (d) => {
          const m = /läuft: http:\/\/localhost:(\d+)/.exec(String(d));
          if (m) resolve(Number(m[1]));
        }),
      );
      for (const host of ['127.0.0.1', '[::1]'])
        expect((await (await fetch(`http://${host}:${port}/api/health`)).json()).ok).toBe(true);
      await expect(listen('::1', port)).rejects.toMatchObject({ code: 'EADDRINUSE' });
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
      await listen('::1', port);
    } finally {
      child.kill();
    }
  });
  it.skipIf(hasIPv6)('ohne IPv6 bleibt es bei der ersten Adresse', async () => {
    expect(await takeSecondAddress(createHttpServer(), 0)).toBeNull();
  });
});
