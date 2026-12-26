// The server ends in an orderly way when its console window is closed (SIGHUP, installation from source).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

it('Serverfenster geschlossen: sichert, schließt die Datenbank und gibt die Sperre frei', async () => {
  const home = mkdtempSync(join(tmpdir(), 'lernpilot-ende-'));
  // Windows can send this signal only by closing a real window; the server sees the same event
  const onLine = "process.stdin.once('data', () => { process.stdin.destroy(); process.emit('SIGHUP'); })";
  const child = spawn(
    process.execPath,
    ['--import', `data:text/javascript,${encodeURIComponent(onLine)}`, 'server/main.ts'],
    {
      env: { ...process.env, LERNPILOT_HOME: home, LERNPILOT_PORT: String(await freePort()) },
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );
  try {
    await new Promise<void>((resolve) => child.stdout.on('data', (d) => String(d).includes('läuft') && resolve()));
    expect(existsSync(join(home, 'server.lock'))).toBe(true);
    const ended = new Promise((resolve) => child.once('exit', resolve));
    child.stdin.write('zu\n');
    // Windows itself ends the process after about 10 s
    expect(await Promise.race([ended, new Promise((r) => setTimeout(r, 9_000, 'läuft noch'))])).toBe(0);
    expect(existsSync(join(home, 'server.lock'))).toBe(false);
    expect(existsSync(join(home, 'lernpilot.db-wal'))).toBe(false);
    expect(readdirSync(join(home, 'backups', 'db')).length).toBe(1);
  } finally {
    child.kill();
  }
}, 30_000);
