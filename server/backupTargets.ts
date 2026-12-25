// Extra backup folders chosen in the settings: checked before use and kept in config.json.
import { randomBytes } from 'node:crypto';
import { readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { APP_NAME } from '../shared/product.ts';
import { updateConfig } from './config.ts';
import { HttpError } from './errors.ts';
import { ROOT } from './version.ts';

const MAX_PATH = 240;

const inside = (parent: string, child: string) => {
  const r = relative(parent, child);
  // '..ablage' is a folder inside; only '..' itself or '..\…' leaves the parent
  return r === '' || (r !== '..' && !r.startsWith('..' + sep) && !isAbsolute(r));
};
/** the real folder behind junctions, symlinks and mapped names; a path that does not exist stays as written */
const real = (p: string) => realpath(p).catch(() => resolve(p));

/** Same drive letter as the data: no help when that disk fails. Network paths (\\nas\…) never count as same. */
export const sameDrive = (home: string, target: string) =>
  /^[a-z]:\\$/i.test(parse(resolve(target)).root) &&
  parse(resolve(target)).root.toLowerCase() === parse(resolve(home)).root.toLowerCase();

/**
 * Checks a folder the user typed: absolute, existing, outside the app's own folders (also behind junctions),
 * empty or already a backup of this app, and writable.
 * Returns the normalised path. The folder is never created: a missing one usually means an unplugged disk.
 */
export async function checkBackupTarget(home: string, raw: unknown, existing: string[]): Promise<string> {
  if (typeof raw !== 'string' || !raw.trim()) throw new HttpError(400, 'Bitte einen Ordner angeben');
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is rejected here
  if (raw.length > MAX_PATH || /[\u0000-\u001f"<>|?*]/.test(raw.trim()))
    throw new HttpError(400, 'Der Pfad enthält unzulässige Zeichen oder ist zu lang');
  if (!isAbsolute(raw.trim()))
    throw new HttpError(400, `Bitte einen vollständigen Pfad angeben, z. B. E:\\${APP_NAME}-Sicherung`);
  const target = resolve(raw.trim());
  const info = await stat(target).catch(() => null);
  if (!info?.isDirectory())
    throw new HttpError(400, 'Ordner nicht gefunden. Ist der USB-Stick eingesteckt oder das Netzlaufwerk verbunden?');
  const [t, h, r] = await Promise.all([real(target), real(home), real(ROOT)]);
  for (const [a, b] of [
    [target, resolve(home)],
    [t, h],
  ])
    if (inside(b, a) || inside(a, b) || inside(resolve(ROOT), a) || inside(r, a))
      throw new HttpError(400, `Das Ziel darf nicht im Daten- oder Programmordner von ${APP_NAME} liegen`);
  const known = await Promise.all(existing.map(real));
  if (known.some((k) => k.toLowerCase() === t.toLowerCase()))
    throw new HttpError(400, 'Dieses Ziel ist schon eingetragen');
  // the app writes db\, files\ and LIESMICH.txt there; it must not mix with or overwrite other files
  const entries = await readdir(target);
  const readmeHead = entries.includes('LIESMICH.txt')
    ? (await readFile(join(target, 'LIESMICH.txt'), 'utf8').catch(() => '')).slice(0, 19)
    : '';
  if (entries.length && readmeHead !== 'LernPilot-Sicherung')
    throw new HttpError(
      400,
      `Der Ordner enthält schon andere Dateien. Bitte einen leeren Ordner oder eine vorhandene ${APP_NAME}-Sicherung wählen`,
    );
  const probe = join(target, `.lernpilot-schreibtest-${randomBytes(4).toString('hex')}`);
  const token = randomBytes(16).toString('hex');
  try {
    await writeFile(probe, token);
    if ((await readFile(probe, 'utf8')) !== token) throw new Error('gelesen ≠ geschrieben');
  } catch (e) {
    throw new HttpError(400, `In diesen Ordner kann ${APP_NAME} nicht schreiben (${(e as Error).message})`);
  } finally {
    await rm(probe, { force: true });
  }
  return target;
}

/** Writes the extra targets into config.json and keeps every other setting there as it was. */
export function saveBackupTargets(home: string, targets: string[]): void {
  updateConfig(home, { backupTargets: targets });
}
