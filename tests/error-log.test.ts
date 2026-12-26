// What the server notes about internal errors: time, kind and place, never content. Every name, path and text that
// could be personal carries the marker word; it must not show up in the file or in the server's output.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runBackups } from '../server/backup.ts';
import { ERROR_FILE, notedErrors, noteError } from '../server/errorLog.ts';
import { DOC_FORMAT } from '../shared/document.ts';
import { makeApp, para } from './helpers.ts';

const MARK = 'Geheimwort';
const newHome = () => mkdtempSync(join(tmpdir(), `lernpilot-${MARK}-`));
const output = () => {
  const lines: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((...a) => void lines.push(a.join(' ')));
  return lines;
};
afterEach(() => vi.restoreAllMocks());

describe('Interne Fehler', () => {
  it('ein Serverfehler steht mit Zeit, Art und Stelle da, ohne Inhalt, Datum oder Pfad', async () => {
    const lines = output();
    const home = newHome();
    const { app, db, h } = await makeApp({ home, password: `${MARK}-123` });
    db.exec('DROP TABLE days');
    const res = await app.inject({
      method: 'PUT',
      url: `/api/days/2026-12-14?q=${MARK}`,
      headers: h,
      payload: { baseRevision: 0, doc: [para('a', MARK)], format: DOC_FORMAT },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'Interner Fehler' });
    const [e] = notedErrors(home);
    expect(e).toMatchObject({ area: 'Server', kind: 'ERR_SQLITE_ERROR', route: 'PUT /api/days/:date', count: 1 });
    expect(e.place).toMatch(/^server\/[\w/]+\.ts:\d+$/);
    expect(Date.now() - Date.parse(e.at)).toBeLessThan(60_000);
    const all = readFileSync(join(home, ERROR_FILE), 'utf8') + lines.join('\n');
    expect(lines.join('\n')).toContain('PUT /api/days/:date');
    expect(all).not.toContain(MARK);
    expect(all).not.toContain('2026-12-14');
  });

  it('eine gescheiterte Sicherung steht da, ohne den Ordner', async () => {
    const lines = output();
    const home = newHome();
    const { db } = await makeApp({ home });
    writeFileSync(join(home, 'keinOrdner'), '');
    await runBackups(db, home, [join(home, 'keinOrdner', MARK)], { force: true, retryDelayMs: 0 });
    const noted = notedErrors(home);
    expect(noted).toHaveLength(1);
    // both tries of the same copy are one entry
    expect(noted[0]).toMatchObject({ area: 'Sicherung', count: 2 });
    expect(noted[0].kind).toMatch(/^E[A-Z]+$/);
    expect(readFileSync(join(home, ERROR_FILE), 'utf8') + lines.join('\n')).not.toContain(MARK);
  });

  it('nimmt aus fremden Fehlern nur, was wie ein Name im Programm aussieht', () => {
    output();
    const home = newHome();
    const strange = Object.assign(new Error(`${MARK}\n    at C:\\Users\\${MARK}\\server\\x.ts:1`), {
      name: `${MARK} mit Text`,
      code: `kein Code: ${MARK}`,
    });
    noteError(home, 'Server', strange);
    noteError(home, 'Server', MARK);
    noteError(home, 'Server', undefined);
    // nothing to tell them apart: one entry, seen three times
    expect(notedErrors(home)).toEqual([{ at: expect.any(String), area: 'Server', kind: 'Error', count: 3 }]);
    expect(readFileSync(join(home, ERROR_FILE), 'utf8')).not.toContain(MARK);
  });

  it('behält die letzten 50 und übersteht eine kaputte Datei', () => {
    output();
    const home = newHome();
    writeFileSync(join(home, ERROR_FILE), '{kaputt');
    expect(notedErrors(home)).toEqual([]);
    for (let i = 0; i < 60; i++)
      noteError(home, 'Server', Object.assign(new Error('x'), { code: `E${'A'.repeat((i % 2) + 1)}` }));
    expect(notedErrors(home)).toHaveLength(50);
  });
});
