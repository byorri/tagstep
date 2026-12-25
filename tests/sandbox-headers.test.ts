import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { openDb } from '../server/db.ts';

async function appWithWeb() {
  const home = mkdtempSync(join(tmpdir(), 'lernpilot-sandbox-'));
  const web = join(home, 'web');
  mkdirSync(web);
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>Tagstep</title>');
  copyFileSync('web/public/sandbox.html', join(web, 'sandbox.html'));
  const db = openDb(join(home, 'lernpilot.db'));
  return buildApp(db, loadConfig(home, { backupTargets: [] }), { webRoot: web });
}

describe('Sandbox-Seite der Spielwiese (ADR 0006)', () => {
  it('kommt mit eigener CSP ohne Netz und nur in diese App einbettbar', async () => {
    const app = await appWithWeb();
    const res = await app.inject({ url: '/sandbox.html', headers: { host: 'localhost:8430' } });
    expect(res.statusCode).toBe(200);
    const csp = String(res.headers['content-security-policy']);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'unsafe-inline'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toMatch(/connect-src|'self' 'unsafe|https:/);
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(csp).toContain("require-trusted-types-for 'script'");
    expect(csp).toContain('trusted-types default lp-boot');
    expect(res.body).toContain('const up = window.parent');
    expect(res.body).toContain('e.source !== up');
  });
  it('ändert nichts an der App selbst', async () => {
    const app = await appWithWeb();
    const res = await app.inject({ url: '/', headers: { host: 'localhost:8430' } });
    expect(String(res.headers['content-security-policy'])).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(String(res.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
    expect(res.headers['x-frame-options']).toBe('DENY');
  });
});
