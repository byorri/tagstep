import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../server/app.ts';
import { type Deployment, loadConfig } from '../server/config.ts';
import { openDb } from '../server/db.ts';
import { newSetupCode } from '../server/setupCode.ts';

export const ORIGIN = 'http://localhost:8430';

type Extra = {
  backupTargets?: string[];
  home?: string;
  password?: string;
  deployment?: Deployment;
  /** test doubles, for example for the starter of the Windows app */
  options?: Parameters<typeof buildApp>[2];
};

/** A server on a new data folder, or on `home` (a second start on the same data); signed in either way. */
export async function makeApp(extra: Extra = {}) {
  const home = extra.home ?? mkdtempSync(join(tmpdir(), 'lernpilot-test-'));
  const cfg = loadConfig(home, { backupTargets: extra.backupTargets ?? [] });
  if (extra.deployment) cfg.deployment = extra.deployment;
  const db = openDb(join(home, 'lernpilot.db'));
  const setupCode = newSetupCode(home);
  const app = await buildApp(db, cfg, { webRoot: join(home, 'no-web'), setupCode, ...extra.options });
  const password = extra.password ?? 'geheim-123';
  // first password with the code, on a second start log in
  let r = await app.inject({
    method: 'POST',
    url: '/api/setup',
    headers: { host: 'localhost:8430', origin: ORIGIN },
    payload: { password, code: setupCode },
  });
  if (r.statusCode === 409)
    r = await app.inject({
      method: 'POST',
      url: '/api/login',
      headers: { host: 'localhost:8430', origin: ORIGIN },
      payload: { password },
    });
  const cookie = String(r.headers['set-cookie']).split(';')[0];
  const h = { host: 'localhost:8430', origin: ORIGIN, cookie };
  return { app, db, home, cfg, h };
}

export const para = (id: string, text: string) => ({
  id,
  type: 'paragraph',
  props: {},
  content: [{ type: 'text', text, styles: {} }],
  children: [],
});
export const heading = (id: string, text: string, level = 2) => ({
  id,
  type: 'heading',
  props: { level },
  content: [{ type: 'text', text, styles: {} }],
  children: [],
});
export const callout = (
  id: string,
  kind: string,
  text: string,
  extra: Record<string, unknown> = {},
  children: unknown[] = [],
) => ({
  id,
  type: 'callout',
  props: { kind, ...extra },
  content: [{ type: 'text', text, styles: {} }],
  children,
});
export const code = (id: string, text: string, language = 'css') => ({
  id,
  type: 'codeBlock',
  props: { language },
  content: [{ type: 'text', text, styles: {} }],
  children: [],
});
export const image = (id: string, url: string, caption: string) => ({
  id,
  type: 'image',
  props: { url, caption, name: 'bild.png' },
  children: [],
});
