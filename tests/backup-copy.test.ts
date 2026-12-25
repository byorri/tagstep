// A share that hangs or hands back wrong bytes, simulated by replacing copyFile for files under a marked folder.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const mode = vi.hoisted(() => ({ value: 'normal' as 'normal' | 'hang' | 'corrupt', release: () => {} }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...fs,
    copyFile: async (src: string, dst: string) => {
      if (!String(dst).includes('lernpilot-kaputt-')) return fs.copyFile(src, dst);
      if (mode.value === 'hang') await new Promise<void>((resolve) => (mode.release = resolve));
      if (mode.value === 'corrupt') return fs.writeFile(dst, 'falsche Bytes');
      return fs.copyFile(src, dst);
    },
  };
});

const { runBackups } = await import('../server/backup.ts');
const { filesDir } = await import('../server/files.ts');
const { getSetting } = await import('../server/db.ts');
const { makeApp } = await import('./helpers.ts');

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const pngName = createHash('sha256').update(PNG).digest('hex') + '.png';
const badTarget = () => mkdtempSync(join(tmpdir(), 'lernpilot-kaputt-'));

describe('Langsame oder fehlerhafte Sicherungsziele', () => {
  it('meldet eine Kopie mit falscher Prüfsumme als Fehler und veröffentlicht nichts davon', async () => {
    mode.value = 'corrupt';
    const { db, home } = await makeApp();
    writeFileSync(join(filesDir(home), pngName), PNG);
    const target = badTarget();
    const r = await runBackups(db, home, [target], { retryDelayMs: 0 });
    expect(r?.map((x) => x.ok)).toEqual([true, false]);
    expect(r?.[1].error).toContain('Prüfsumme');
    expect(readdirSync(join(target, 'files'))).toEqual([]);
    expect(existsSync(join(target, 'db'))).toBe(true);
    expect(readdirSync(join(target, 'db'))).toEqual([]);
  });

  it('wartet auf ein hängendes Ziel nur begrenzt, sichert lokal weiter und meldet Erfolg erst nach fertiger Kopie', async () => {
    mode.value = 'hang';
    const { db, home } = await makeApp();
    writeFileSync(join(filesDir(home), pngName), PNG);
    const target = badTarget();
    const first = await runBackups(db, home, [target], { retryDelayMs: 0, copyTimeoutMs: 50 });
    expect(first?.map((x) => x.ok)).toEqual([true, false]);
    expect(first?.[1].error).toContain('zu langsam');
    // the next run still writes the local backup and does not start a second copy into the same target
    const second = await runBackups(db, home, [target], { force: true, retryDelayMs: 0, copyTimeoutMs: 50 });
    expect(second?.[0].ok).toBe(true);
    expect(second?.[1].error).toContain('läuft noch');
    const status = () => JSON.parse(getSetting(db, 'backup_status') ?? '[]');
    expect(status()[1].ok).toBe(false);
    // the share answers again: the copy finishes, is checked and recorded as a success
    mode.value = 'normal';
    mode.release();
    await vi.waitFor(() => expect(status()[1].ok).toBe(true), { timeout: 3000 });
    expect(readdirSync(join(target, 'files'))).toEqual([pngName]);
    expect(readdirSync(join(target, 'db')).filter((f) => f.endsWith('.sqlite'))).toHaveLength(1);
  });
});
