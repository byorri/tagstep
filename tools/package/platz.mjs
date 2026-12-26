// Keeps disk space free for Windows while packages are built and tested. When a drive runs full, Windows deletes its
// shadow copies, and with them the restore points and earlier versions of files. Every tool here that needs much space
// starts with `await withSpace(<GB it needs>)`:
//   - it refuses to start unless that much is free on top of the reserve,
//   - it stops the run, children included, as soon as the free space falls below the reserve,
//   - it lets only one such run work at a time,
//   - it says so when Windows deleted shadow copies meanwhile; that also happens with enough free space, when more
//     was overwritten than the limit set for them holds.
// Any other heavy command, such as loading images into Docker:
//   node tools/package/platz.mjs <GB it needs> <command> [arguments]      npm and other scripts: cmd /c npm …
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const GB = 1024 ** 3;
/**
 * Always left free, in GB; LERNPILOT_RESERVE_GB can only raise it. Windows removes restore points while 20 GB or less
 * are free, a run that is being stopped still writes for a moment, and the applications in daily use need room too.
 */
export const RESERVE = Math.max(30, Number(process.env.LERNPILOT_RESERVE_GB) || 0);
/** Exit code of a run that was refused or stopped for lack of space. */
export const NO_SPACE = 3;
const INSIDE = 'LERNPILOT_PLATZ_GEPRUEFT';
const LOCK = join(tmpdir(), 'schwerer-lauf.pid'); // the same for every project on this PC

const gb = (bytes) => `${(bytes / GB).toFixed(1).replace('.', ',')} GB`;

/** The least free space of the drives a run writes to: its folder, and the system drive with WSL, the sandbox and %TEMP%. */
export function freeSpace(dir = process.cwd()) {
  const drives = process.platform === 'win32' ? [dir, `${process.env.SystemDrive ?? 'C:'}\\`] : [dir];
  return Math.min(...drives.map((d) => {
    const s = statfsSync(d);
    return s.bavail * s.bsize;
  }));
}

/** Stops everything in WSL: ending wsl.exe alone does not end what it started there. */
export const stopWsl = () => spawnSync('wsl.exe', ['--shutdown'], { stdio: 'ignore' });

/** The ids of the running Windows sandboxes. Their processes say less: they also stay without an open one. */
export function sandboxes() {
  const { error, stdout } = spawnSync('wsb.exe', ['list'], { encoding: 'utf8' });
  if (error) throw error;
  return stdout.match(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/gi) ?? [];
}

/** Closes them; a sandbox does not belong to the process that opened it. */
export function closeSandbox() {
  let ids = [];
  try {
    ids = sandboxes();
  } catch {
    // no wsb.exe, so no sandbox
  }
  for (const id of ids) spawnSync('wsb.exe', ['stop', '--id', id], { stdio: 'ignore' });
}

/** How often Windows deleted shadow copies since then, from the event log; undefined where it cannot be read. */
function lostCopies(since) {
  if (process.platform !== 'win32') return undefined;
  const ids = [24, 25, 33, 35, 36].map((id) => `EventID=${id}`).join(' or ');
  const query = `*[System[Provider[@Name='Volsnap' or @Name='volsnap'] and (${ids}) and TimeCreated[@SystemTime>='${since.toISOString()}']]]`;
  const { status, stdout } = spawnSync('wevtutil.exe', ['qe', 'System', `/q:${query}`, '/f:xml'], { encoding: 'utf8' });
  return status === 0 ? stdout.split('<Event ').length - 1 : undefined;
}

function stopTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else process.kill(-child.pid, 'SIGKILL');
}

/** Runs a command under watch and returns its exit code, NO_SPACE when it was refused or stopped. */
export async function runWatched(cmd, args, o) {
  const { need, reserve = RESERVE, free = freeSpace, every = 1000, onStop = () => {}, env = process.env, log = console.error } = o;
  const started = new Date();
  const before = free();
  if (before < (reserve + need) * GB) {
    log(`\nABBRUCH, nichts gestartet: ${gb(before)} frei. Der Lauf braucht ${need} GB, und ${reserve} GB bleiben immer frei.`);
    return NO_SPACE;
  }
  const child = spawn(cmd, args, { stdio: 'inherit', env, detached: process.platform !== 'win32' });
  let least = before;
  let stopped = false;
  const watch = setInterval(() => {
    const now = free();
    least = Math.min(least, now);
    if (stopped || now >= reserve * GB) return;
    stopped = true;
    log(`\nABBRUCH: nur noch ${gb(now)} frei, die Reserve von ${reserve} GB ist angebrochen. Der Lauf wird beendet.`);
    stopTree(child);
    onStop();
  }, every);
  const code = await new Promise((done, failed) => {
    child.on('error', failed);
    child.on('close', done);
  }).finally(() => clearInterval(watch));
  log(`Speicherplatz: ${gb(before)} frei beim Start, ${gb(least)} im Tiefpunkt, ${gb(free())} am Ende.`);
  const lost = lostCopies(started);
  if (lost === undefined) log('Ob Windows dabei Schattenkopien gelöscht hat, ließ sich hier nicht prüfen.');
  else if (lost) log(`ACHTUNG: Windows hat während des Laufs Schattenkopien gelöscht (${lost} Einträge von Volsnap im Ereignisprotokoll).`);
  return stopped ? NO_SPACE : (code ?? 1);
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** Takes the place of the one heavy run; returns how to give it back, or what holds it. */
export function claim(file = LOCK) {
  for (;;) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' });
      return { release: () => rmSync(file, { force: true }) };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    try {
      const pid = Number(readFileSync(file, 'utf8'));
      if (pid && alive(pid)) return { heldBy: `Prozess ${pid}` };
      // empty: the other run is just writing its number
      if (!pid && Date.now() - statSync(file).mtimeMs < 10_000) return { heldBy: 'ein anderer Lauf' };
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    rmSync(file, { force: true });
  }
}

/**
 * First line of a tool: starts the same tool again under watch and ends with its exit code. Returns only inside the
 * watched run, also for tools which that one starts. need: GB at the peak; onStop: what taskkill does not reach.
 */
export async function withSpace(need, onStop) {
  if (process.env[INSIDE]) return;
  const place = claim();
  if (place.heldBy) {
    console.error(`ABBRUCH, nichts gestartet: Gerade baut oder testet ${place.heldBy} (${LOCK}). Schwere Läufe nur nacheinander.`);
    process.exit(NO_SPACE);
  }
  // Ctrl+C reaches the watched run itself; this process waits for it and gives the place back
  process.on('SIGINT', () => {});
  let code;
  try {
    code = await runWatched(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { need, onStop, env: { ...process.env, [INSIDE]: '1' } });
  } finally {
    place.release();
  }
  process.exit(code);
}

if (import.meta.main) {
  const [need, command, ...args] = process.argv.slice(2);
  if (!(Number(need) > 0) || !command) throw new Error('node tools/package/platz.mjs <GB> <Befehl> [Argumente]');
  await withSpace(Number(need), () => {
    closeSandbox();
    stopWsl();
  });
  const { status, error } = spawnSync(command, args, { stdio: 'inherit' });
  if (error) console.error(`${command} ließ sich nicht starten (${error.code}). Skripte wie npm unter Windows so: cmd /c npm …`);
  process.exit(status ?? 1);
}
