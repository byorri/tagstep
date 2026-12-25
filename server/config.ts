import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { ROOT } from './version.ts';

export type Config = {
  home: string;
  port: number;
  host: string;
  /** Extra backup folders, ideally on another device (NAS share, USB disk). The local folder home/backups is always used. */
  backupTargets: string[];
  /** Extra host names allowed in the Host header besides localhost and *.ts.net. */
  allowedHosts: string[];
  backupIntervalMinutes: number;
  /** true when LERNPILOT_BACKUP_TARGETS sets the extra targets: then the app does not change them */
  targetsFromEnv: boolean;
  /** how this server runs; only changes hints in messages and the page (where to restore, how to reach it) */
  deployment: Deployment;
};

export const DEPLOYMENTS = ['local', 'windows', 'docker'] as const;
export type Deployment = (typeof DEPLOYMENTS)[number];

/** 'a, b;c' → ['a', 'b', 'c'] */
const list = (value: string | undefined, separator: RegExp) =>
  (value || undefined) // empty counts as not set: compose files pass "${X:-}" for options left out
    ?.split(separator)
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Written by tools/windows/install.ps1 into the installed checkout only (gitignored). Without it a
 * checkout is a development copy: it must name its own data folder and must not take the port
 * Tailscale forwards to, so development code never opens, migrates or serves the real learning data.
 */
export const PRODUCTION_MARKER = join(ROOT, '.lernpilot-production');
export const PRODUCTION_PORT = 8430;
const isProductionCheckout = () => existsSync(PRODUCTION_MARKER);

export function defaultHome(): string {
  if (process.env.LERNPILOT_HOME) return process.env.LERNPILOT_HOME;
  if (!isProductionCheckout())
    throw new Error(
      'Dies ist keine Produktivinstallation: bitte LERNPILOT_HOME (eigener Datenordner) und LERNPILOT_PORT setzen.',
    );
  const base = process.env.LOCALAPPDATA ?? join(process.env.HOME ?? '.', '.local', 'share');
  return join(base, 'LernPilot');
}

export function loadConfig(home = defaultHome(), overrides: Partial<Config> = {}): Config {
  mkdirSync(home, { recursive: true });
  const file = join(home, 'config.json');
  let fromFile: Partial<Config> = {};
  if (existsSync(file)) fromFile = JSON.parse(readFileSync(file, 'utf8')) as Partial<Config>;
  const deployment = (process.env.LERNPILOT_DEPLOYMENT ?? 'local') as Deployment;
  if (!DEPLOYMENTS.includes(deployment))
    throw new Error(`LERNPILOT_DEPLOYMENT="${deployment}" ist unbekannt (erlaubt: ${DEPLOYMENTS.join(', ')})`);
  // Linux paths may hold commas, so the targets are separated by ';' (or new lines)
  const envTargets = list(process.env.LERNPILOT_BACKUP_TARGETS, /[;\n]/);
  for (const t of envTargets ?? [])
    if (!isAbsolute(t)) throw new Error(`LERNPILOT_BACKUP_TARGETS: "${t}" ist kein vollständiger Pfad`);
  const cfg: Config = {
    home,
    // 'auto': the stored port, else 0 = main.ts chooses one (server/port.ts)
    port:
      process.env.LERNPILOT_PORT === 'auto'
        ? Number(fromFile.port ?? 0)
        : Number(process.env.LERNPILOT_PORT ?? fromFile.port ?? 8430),
    host: process.env.LERNPILOT_HOST || fromFile.host || '127.0.0.1',
    backupTargets: envTargets ?? fromFile.backupTargets ?? [],
    allowedHosts: [...(fromFile.allowedHosts ?? []), ...(list(process.env.LERNPILOT_ALLOWED_HOSTS, /,/) ?? [])],
    backupIntervalMinutes: fromFile.backupIntervalMinutes ?? 60,
    targetsFromEnv: envTargets !== undefined,
    deployment,
    ...overrides,
  };
  return cfg;
}

/** Writes `patch` into config.json and keeps every other setting there as it was. */
export function updateConfig(home: string, patch: Record<string, unknown>): void {
  const file = join(home, 'config.json');
  const current = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {};
  writeFileSync(file + '.tmp', JSON.stringify({ ...current, ...patch }, null, 2));
  renameSync(file + '.tmp', file);
}

export function refuseProductionPort(port: number): void {
  if (port === PRODUCTION_PORT && !isProductionCheckout())
    throw new Error(`Port ${PRODUCTION_PORT} gehört der Produktivinstallation: bitte LERNPILOT_PORT setzen.`);
}
