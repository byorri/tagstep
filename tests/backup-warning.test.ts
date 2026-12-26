// When does the day page speak up about the backup, and what does it say? (web/src/lib/backupWarning.ts)
import { describe, expect, it } from 'vitest';
import { backupWarning } from '../web/src/lib/backupWarning.ts';

const NOW = Date.parse('2027-01-14T10:00:00Z');
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const LOCAL = 'C:\\Daten\\backups';
const USB = 'E:\\Tagstep-Sicherung';
const local = { target: LOCAL, ok: true, at: ago(0), lastOk: ago(0) };
const gone = "ENOENT: no such file or directory, mkdir 'E:\\Tagstep-Sicherung\\db'";
const usb = (lastOk?: string, error = gone) => ({ target: USB, ok: false, at: ago(0), error, lastOk });
const warn = (...backups: Parameters<typeof backupWarning>[0]['backups']) =>
  backupWarning({ backups, backupTargets: [{ path: USB }] }, NOW);

describe('Hinweis auf eine fehlende Sicherung', () => {
  it('schweigt, solange alles gelingt oder nichts zu sichern war', () => {
    expect(warn()).toBeNull();
    expect(warn(local, { target: USB, ok: true, at: ago(90), lastOk: ago(90) })).toBeNull();
  });

  it('meldet das zweite Ziel erst nach 24 Stunden', () => {
    expect(warn(local, usb(ago(23)))).toBeNull();
    expect(warn(local, usb(ago(25)))).toMatchObject({
      kind: 'ziel',
      label: 'Sicherung prüfen',
      title: 'Die zweite Sicherung fehlt seit einem Tag',
      target: USB,
    });
    expect(warn(local, usb(ago(50)))?.title).toBe('Die zweite Sicherung fehlt seit 2 Tagen');
  });

  it('meldet ein Ziel, in das noch nie gesichert wurde, sofort', () => {
    expect(warn(local, usb())?.title).toBe('Die zweite Sicherung ist noch nie gelungen');
  });

  it('meldet die Sicherung auf dem Server sofort und vor allem anderen', () => {
    const failed = { ...local, ok: false, error: 'ENOSPC: no space left on device, write', lastOk: ago(1) };
    const w = warn(failed, usb(ago(50), 'Die lokale Sicherung ist fehlgeschlagen'));
    expect(w).toMatchObject({
      kind: 'server',
      label: 'Keine neue Sicherung',
      title: 'Die letzte Sicherung ist fehlgeschlagen',
    });
    expect(w?.reason).toMatch(/kein Platz mehr/);
    expect(warn({ ...failed, lastOk: ago(50) })?.title).toBe('Seit 2 Tagen gibt es keine neue Sicherung');
  });

  it('trennt immer zwischen Mitschrift und Sicherung', () => {
    const all = [warn(local, usb(ago(50))), warn({ ...local, ok: false, error: 'EIO' })];
    // the warning knows the backup, not the text on the screen: it must not call that saved
    for (const w of all) {
      expect(w?.calm).toMatch(
        /^Das betrifft nur die Sicherung\. Ob dein Text gespeichert ist, zeigt die Speicheranzeige\./,
      );
      expect(JSON.stringify(w)).not.toMatch(/sind gespeichert/);
    }
  });

  it('schweigt über ein ausgetragenes Ziel', () => {
    expect(backupWarning({ backups: [local, usb(ago(50))], backupTargets: [] }, NOW)).toBeNull();
  });
});
