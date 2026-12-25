import { describe, expect, it } from 'vitest';
import { dataFingerprint } from '../server/backup.ts';
import { makeApp } from './helpers.ts';

describe('Einstellungen für alle Geräte', () => {
  it('liefert HTML, CSS und JavaScript als Vorgabe und speichert eine eigene Auswahl', async () => {
    const { app, h, db } = await makeApp();
    const get = async () => (await app.inject({ method: 'GET', url: '/api/preferences', headers: h })).json();
    expect(await get()).toEqual({ codeLanguages: { enabled: ['html', 'css', 'javascript'], preferred: 'css' } });

    const before = dataFingerprint(db);
    const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/preferences', headers: h, payload });
    const ok = await put({
      codeLanguages: { enabled: ['html', 'css', 'javascript', 'python', 'css'], preferred: 'python' },
    });
    expect(ok.statusCode).toBe(200);
    expect(await get()).toEqual({
      codeLanguages: { enabled: ['html', 'css', 'javascript', 'python'], preferred: 'python' },
    });
    expect(dataFingerprint(db)).not.toBe(before);
  });

  it('weist ungültige Werte ab und ändert dann nichts', async () => {
    const { app, h } = await makeApp();
    const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/preferences', headers: h, payload });
    for (const bad of [
      {},
      { codeLanguages: { enabled: 'css', preferred: 'css' } },
      { codeLanguages: { enabled: ['<script>'], preferred: 'text' } },
      { codeLanguages: { enabled: ['css'], preferred: 'python' } },
      { codeLanguages: { enabled: Array.from({ length: 81 }, (_, i) => 'l' + i), preferred: 'text' } },
    ]) {
      expect((await put(bad)).statusCode, JSON.stringify(bad)).toBe(400);
    }
    const now = (await app.inject({ method: 'GET', url: '/api/preferences', headers: h })).json();
    expect(now.codeLanguages.enabled).toEqual(['html', 'css', 'javascript']);
  });

  it('ist ohne Anmeldung und von fremder Herkunft nicht änderbar', async () => {
    const { app, h } = await makeApp();
    const payload = { codeLanguages: { enabled: ['css'], preferred: 'css' } };
    const noLogin = await app.inject({ method: 'GET', url: '/api/preferences', headers: { host: h.host } });
    expect(noLogin.statusCode).toBe(401);
    const foreign = await app.inject({
      method: 'PUT',
      url: '/api/preferences',
      headers: { ...h, origin: 'https://evil.example' },
      payload,
    });
    expect(foreign.statusCode).toBe(403);
  });
});
