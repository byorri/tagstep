import type { Status } from '../views/settings/BackupSettings.tsx';
import { fmtMoment } from './dates.ts';

const DAY = 86_400_000;

export type BackupWarning = {
  /** the server's own backup, or a further target (USB drive, NAS) */
  kind: 'server' | 'ziel';
  label: string;
  title: string;
  /** the folder of a further target; `reason` goes on after its name */
  target?: string;
  reason: string;
  lastOk?: string;
  /** what is not in danger: the notes are saved, whatever the backup does */
  calm: string;
};

type Input = Pick<Status, 'backups'> & { backupTargets: { path: string }[] };

/**
 * The server's own backup is reported at once, without it there is none. A further target only when its last good copy
 * is older than a day: a drive unplugged for an hour is no news. The first entry of `backups` is the server's own.
 */
export function backupWarning({ backups: [local, ...others], backupTargets }: Input, now = Date.now()) {
  if (!local) return null;
  const age = (lastOk?: string) => (lastOk ? now - Date.parse(lastOk) : Number.POSITIVE_INFINITY);
  const since = (lastOk?: string) => {
    const days = Math.floor(age(lastOk) / DAY);
    return days === 1 ? 'einem Tag' : `${days} Tagen`;
  };
  if (!local.ok) {
    const { lastOk, error = '' } = local;
    return {
      kind: 'server',
      label: 'Keine neue Sicherung',
      title:
        lastOk && age(lastOk) >= DAY
          ? `Seit ${since(lastOk)} gibt es keine neue Sicherung`
          : 'Die letzte Sicherung ist fehlgeschlagen',
      reason: /ENOSPC/.test(error)
        ? 'Auf der Festplatte des Servers ist kein Platz mehr.'
        : /EACCES|EPERM/.test(error)
          ? 'Der Sicherungsordner auf dem Server lässt sich nicht beschreiben.'
          : `Der Server meldet: ${error}.`,
      lastOk,
      calm: 'Das betrifft nur die Sicherung. Ob dein Text gespeichert ist, zeigt die Speicheranzeige. Bei einem Defekt fehlt alles, was seit der letzten Sicherung dazugekommen ist.',
    } satisfies BackupWarning;
  }
  const failed = others.find(
    (b) => !b.ok && age(b.lastOk) >= DAY && backupTargets.some(({ path }) => path === b.target),
  );
  if (!failed) return null;
  const { target, lastOk, error = '' } = failed;
  const name = backupTargets.length > 1 ? 'Eine weitere Sicherung' : 'Die zweite Sicherung';
  return {
    kind: 'ziel',
    label: 'Sicherung prüfen',
    title: lastOk ? `${name} fehlt seit ${since(lastOk)}` : `${name} ist noch nie gelungen`,
    target,
    reason: /ENOENT|ENODEV|ENOTDIR|ENXIO|EHOST|ENET/.test(error)
      ? 'ist nicht erreichbar. Ist die USB-Festplatte oder das NAS angeschlossen?'
      : /ENOSPC/.test(error)
        ? 'hat keinen Platz mehr.'
        : /EACCES|EPERM/.test(error)
          ? 'lässt sich nicht beschreiben.'
          : `meldet: ${error}.`,
    lastOk,
    calm: `Das betrifft nur die Sicherung. Ob dein Text gespeichert ist, zeigt die Speicheranzeige. Auf diesem Server läuft die Sicherung weiter, zuletzt ${fmtMoment(local.lastOk ?? local.at)}.`,
  } satisfies BackupWarning;
}
