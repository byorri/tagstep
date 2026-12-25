import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { isAbsolute, join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** True when `path` lies below `base` (also on another drive, where relative() gives an absolute path). */
export function inside(base: string, path: string): boolean {
  const rel = relative(base, path);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

type ProcessInfo = { cmd: string | null; started: number | null };

/** Command line and start time (ms) of a living process; a field is null when it cannot be read. */
export function processInfo(pid: number): ProcessInfo {
  if (process.platform === 'win32') {
    const r = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($p) { @{ cmd = $p.CommandLine; started = ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds() } | ConvertTo-Json -Compress }`,
      ],
      { encoding: 'utf8', timeout: 15_000, windowsHide: true },
    );
    if (r.status !== 0 || !r.stdout.trim()) return { cmd: null, started: null };
    const info = JSON.parse(r.stdout) as { cmd: unknown; started: unknown };
    return {
      cmd: typeof info.cmd === 'string' ? info.cmd : null,
      started: typeof info.started === 'number' ? info.started : null,
    };
  }
  try {
    return { cmd: readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' '), started: null };
  } catch {
    return { cmd: null, started: null };
  }
}

const LOCK = 'server.lock';
/** when this process started, as Windows counts it (a few ms before Node sets its time origin) */
const STARTED = Math.round(performance.timeOrigin);
const SAME_START_MS = 10_000;

type Owner = { pid: number; started: number | null };

function readLock(home: string): Owner | null {
  let text: string;
  try {
    text = readFileSync(join(home, LOCK), 'utf8').trim();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  if (/^\d+$/.test(text)) return { pid: Number(text), started: null }; // written by LernPilot 0.3
  try {
    const o = JSON.parse(text) as { pid?: unknown; started?: unknown };
    if (Number.isInteger(o.pid) && (o.pid as number) > 0)
      return { pid: o.pid as number, started: typeof o.started === 'number' ? o.started : null };
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
  }
  return { pid: 0, started: null }; // unreadable: stale
}

/**
 * The process id of a Tagstep server that uses `home`, or null. server.lock survives a crash or a power cut,
 * and Windows reuses process ids, so a living process only counts when it started when the lock says (0.4 locks)
 * and its command line is a Tagstep server. A process whose details cannot be read counts too, so a doubt never
 * starts a second server on the same data. The calling process counts as running (its own server holds the lock)
 * unless `starting`: a server that has not taken its lock yet finds its own id only in a stale lock.
 */
export function runningServer(home: string, { fileLock = fileLockDefault() }: LockOptions = {}): number | null {
  if (fileLock) {
    // the file lock says it for sure, also for a server in another container (other process ids)
    if (held.has(home)) return process.pid;
    if (!existsSync(home)) return null; // no folder, no server (a restore onto a new machine creates it)
    const probe = tryFileLock(home);
    if (!probe) return readLock(home)?.pid || -1;
    probe.close();
    return legacyOwner(home);
  }
  const owner = readLock(home);
  if (!owner) return null;
  if (owner.pid === process.pid) return owner.pid;
  if (owner.pid <= 0 || !pidAlive(owner.pid)) return null;
  const info = processInfo(owner.pid);
  if (owner.started !== null && info.started !== null && Math.abs(info.started - owner.started) > SAME_START_MS)
    return null;
  return info.cmd === null || /server[\\/]main\.ts/.test(info.cmd) ? owner.pid : null;
}

/** One name per data folder, however it is spelled. The operating system frees it when the process ends. */
function lockName(home: string): string {
  const path = realpathSync.native(home);
  const key = createHash('sha256')
    .update(process.platform === 'win32' ? path.toLowerCase() : path)
    .digest('hex')
    .slice(0, 32);
  // shortcut: Linux abstract socket; macOS has none and would need a lock file there, upgrade if it ever runs there
  return process.platform === 'win32' ? `\\\\.\\pipe\\lernpilot-${key}` : `\0lernpilot-${key}`;
}

const held = new Map<string, Server | DatabaseSync>();

type LockOptions = { fileLock?: boolean };
/**
 * Off Windows the lock is SQLite's lock on a file in the data folder. A Linux socket name exists per network
 * namespace only, so two containers on one volume would not see each other's; a file lock on the same disk they
 * do. The operating system frees it when the process ends. Never on a network share (NFS, SMB): ADR 0008.
 */
const fileLockDefault = () => process.platform !== 'win32';
const FILE_LOCK = 'server.lock.sqlite';

/** A server of an older version holds no file lock, only server.lock: it counts while it runs (process check). */
function legacyOwner(home: string): number | null {
  const owner = readLock(home);
  if (!owner || owner.pid <= 0 || owner.pid === process.pid || !pidAlive(owner.pid)) return null;
  const info = processInfo(owner.pid);
  if (owner.started !== null && info.started !== null && Math.abs(info.started - owner.started) > SAME_START_MS)
    return null;
  return info.cmd !== null && /server[\\/]main\.ts/.test(info.cmd) ? owner.pid : null;
}

function tryFileLock(home: string): DatabaseSync | null {
  const db = new DatabaseSync(join(home, FILE_LOCK));
  try {
    db.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
    return db;
  } catch (e) {
    db.close();
    if ((e as { errcode?: number }).errcode === 5) return null; // SQLITE_BUSY: another process holds it
    throw e;
  }
}

/**
 * Takes the lock on `home` before anything touches the data: a named pipe only one process can hold, freed by
 * the operating system even after a crash or a power cut, so there is no stale lock to take over and no race.
 * server.lock then records who holds it, for the message to a second start and for 0.3. A running 0.3 server
 * holds no pipe; its server.lock still counts.
 * Returns null, or the id of the server that holds it (-1 when that is unknown).
 */
export async function acquireLock(
  home: string,
  { fileLock = fileLockDefault() }: LockOptions = {},
): Promise<number | null> {
  if (fileLock) {
    const db = tryFileLock(home);
    if (!db) return readLock(home)?.pid || -1;
    const legacy = legacyOwner(home);
    if (legacy) {
      db.close();
      return legacy;
    }
    held.set(home, db);
    writeFileSync(join(home, LOCK), JSON.stringify({ pid: process.pid, started: STARTED }));
    return null;
  }
  const pipe = createServer();
  const got = await new Promise<boolean>((resolve, reject) => {
    pipe.once('error', (e: NodeJS.ErrnoException) => (e.code === 'EADDRINUSE' ? resolve(false) : reject(e)));
    pipe.listen(lockName(home), () => resolve(true));
  });
  if (!got) {
    const owner = readLock(home);
    return owner && owner.pid > 0 ? owner.pid : -1;
  }
  // LernPilot 0.3 holds no pipe, only server.lock with its bare process id
  const legacy = readLock(home)?.started === null ? runningServer(home) : null;
  if (legacy && legacy !== process.pid) {
    pipe.close();
    return legacy;
  }
  pipe.unref(); // the lock does not keep the process alive
  held.set(home, pipe);
  writeFileSync(join(home, LOCK), JSON.stringify({ pid: process.pid, started: STARTED }));
  return null;
}

/** Gives the lock back; server.lock goes only while it is this process's own. */
export function releaseLock(home: string): void {
  held.get(home)?.close();
  held.delete(home);
  if (readLock(home)?.pid === process.pid) rmSync(join(home, LOCK), { force: true });
}

type RedirectOptions = {
  localAppData?: string;
  roamingAppData?: string;
  /** writes the probe file; replaced in tests to act like a redirecting package */
  write?: (file: string) => void;
};

/**
 * Windows app packages (MSIX, for example the Claude or Codex desktop app) silently redirect writes below
 * %LOCALAPPDATA% and %APPDATA% into %LOCALAPPDATA%\Packages\<app>\LocalCache, and the processes they start end
 * with them. A server started from such an app would keep its data where only that app sees it. Returns the
 * folder the writes for `home` really go to, or null when `home` is not redirected.
 */
export function redirectedHome(
  home: string,
  {
    localAppData = process.env.LOCALAPPDATA,
    roamingAppData = process.env.APPDATA,
    write = (f) => writeFileSync(f, ''),
  }: RedirectOptions = {},
): string | null {
  if (!localAppData) return null;
  const packages = join(localAppData, 'Packages');
  if (!existsSync(packages)) return null;
  for (const [base, layer] of [
    [localAppData, 'Local'],
    [roamingAppData, 'Roaming'],
  ] as const) {
    if (!base) continue;
    if (!inside(base, home)) continue;
    const rel = relative(base, home);
    // the probe goes into the AppData folder itself, so a redirected run does not even create `home`
    const probe = `.lernpilot-probe-${process.pid}-${Date.now()}`;
    write(join(base, probe));
    try {
      for (const app of readdirSync(packages)) {
        const cache = join(packages, app, 'LocalCache', layer);
        if (existsSync(join(cache, probe))) return join(cache, rel);
      }
    } finally {
      rmSync(join(base, probe), { force: true }); // a redirected delete removes the redirected copy
    }
  }
  return null;
}
