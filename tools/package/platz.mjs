// Keeps disk space free for Windows while packages are built and tested. When a drive runs full, Windows deletes its
// shadow copies, and with them the restore points and earlier versions of files. Every tool here that needs much space
// starts with `await withSpace(<GB it needs>)`:
//   - it refuses to start unless that much is free on top of the reserve,
//   - it stops the run as soon as the free space falls below the reserve: the processes the run started, those in WSL
//     included, and its own sandbox, nothing else on the PC,
//   - it lets only one such run work at a time,
//   - it says so when Windows deleted shadow copies meanwhile; that also happens with enough free space, when more
//     was overwritten than the limit set for them holds.
// Any other heavy command, such as loading images into Docker:
//   node tools/package/platz.mjs <GB it needs> <command> [arguments]      npm and other scripts: cmd /c npm …
// Docker gives up a build, a pull or a load when the docker command behind it ends. Containers go on, they belong to the
// Docker service: a command that starts some has to end them itself.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const GB = 1024 ** 3;
/**
 * Always left free, in GB; LERNPILOT_RESERVE_GB can only raise it. Windows removes restore points while 20 GB or less
 * are free, a run that is being stopped still writes for a moment, and the applications in daily use need room too.
 */
export const RESERVE = Math.max(30, Number(process.env.LERNPILOT_RESERVE_GB) || 0);
/** Exit code of a run that was refused or stopped for lack of space. */
export const NO_SPACE = 3;
/** Holds the id of the run in every process it starts, also in WSL. */
const RUN = 'LERNPILOT_LAUF';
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

/** All processes of this Windows: number, number of the parent, start in ms. */
function processes() {
  const each = "'{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.ToFileTimeUtc()";
  const query = `Get-CimInstance Win32_Process | Where-Object CreationDate | ForEach-Object { ${each} }`;
  const { stdout } = spawnSync('powershell.exe', ['-NoProfile', '-Command', query], { encoding: 'utf8', timeout: 60_000 });
  const lines = (stdout ?? '').match(/^\d+ \d+ \d+/gm) ?? [];
  return lines.map((l) => l.split(' ').map(Number)).map(([pid, parent, time]) => ({ pid, parent, start: time / 1e4 - 11_644_473_600_000 }));
}

/**
 * What the known processes (number -> start) started, directly and further on; adds it to them. Windows gives numbers
 * out again and keeps naming a parent that is gone, so the number alone would also hit strangers: a child started
 * after its parent, and a known number with another start is another process.
 */
export function descendants(list, known) {
  for (const p of list) if (known.has(p.pid) && known.get(p.pid) !== p.start) known.delete(p.pid);
  const found = [];
  for (let before = -1; before !== found.length; ) {
    before = found.length;
    for (const p of list) {
      if (known.has(p.pid) || !known.has(p.parent) || p.start < known.get(p.parent)) continue;
      known.set(p.pid, p.start);
      found.push(p.pid);
    }
  }
  return found;
}

/**
 * Ends a process and what it started, and nothing else (taskkill /T goes by the parent's number alone). On Windows a
 * process whose starter ended before cannot be told from a stranger, so it goes on; no tool here leaves one behind.
 */
function stopTree(child, started) {
  if (process.platform !== 'win32') return process.kill(-child.pid, 'SIGKILL');
  let known;
  // again for what was just being started
  for (let round = 0; round < 3; round++) {
    const list = processes();
    if (!list.length) console.error('Was der Lauf gestartet hat, ließ sich nicht ermitteln. Bitte prüfen, ob davon noch etwas läuft.');
    known ??= new Map([[child.pid, list.find((p) => p.pid === child.pid)?.start ?? started.getTime()]]);
    const own = descendants(list, known);
    if (round === 0) child.kill();
    else if (!own.length) return;
    for (const pid of own) {
      try {
        process.kill(pid);
      } catch {
        // gone by itself
      }
    }
  }
}

/** Ends the processes whose environment holds the line given as $1. */
export const STOP_MARKED = `for s in TERM KILL; do
  for p in /proc/[0-9]*; do
    grep -qzxF "$1" $p/environ && kill -$s \${p#/proc/}
  done 2>/dev/null
  sleep 1
done
`;

/** Ends what the run started in WSL; ending wsl.exe alone does not. Everything else there goes on. */
function stopInWsl(run) {
  const wsl = (args, input) => spawnSync('wsl.exe', args, { input, encoding: 'utf8', env: { ...process.env, WSL_UTF8: '1' } });
  // where no distribution runs there is nothing to end, and the next line would start one
  if (!wsl(['--list', '--running', '--quiet']).stdout?.trim()) return;
  wsl(['-e', 'sh', '-s', `${RUN}=${run}`], STOP_MARKED);
}

/** The ids of the running Windows sandboxes. Their processes say less: they also stay without an open one. */
export function sandboxes() {
  const { error, stdout } = spawnSync('wsb.exe', ['list'], { encoding: 'utf8' });
  if (error) throw error;
  return stdout.match(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/gi) ?? [];
}

const sandboxFile = (run) => join(tmpdir(), `schwerer-lauf-${run}.sandbox`);

/** Notes the sandbox of this run, since it does not belong to the process that opened it: without id just before opening. */
export const noteSandbox = (id = '') => writeFileSync(sandboxFile(process.env[RUN]), id);

/** Closes the sandbox of the run, if it opened one, and no other. */
export async function closeSandbox(run = process.env[RUN]) {
  let id;
  try {
    id = readFileSync(sandboxFile(run), 'utf8');
  } catch {
    return;
  }
  // stopped while it was opening: the run made sure that no other was open, so the first one is its own
  for (let i = 0; !id && i < 60; i++) {
    id = sandboxes()[0];
    if (!id) await sleep(1000);
  }
  if (id) spawnSync('wsb.exe', ['stop', '--id', id], { stdio: 'ignore' });
}

/** How often Windows deleted shadow copies since then, from the event log; undefined where it cannot be read. */
function lostCopies(since) {
  if (process.platform !== 'win32') return undefined;
  const ids = [24, 25, 33, 35, 36].map((id) => `EventID=${id}`).join(' or ');
  const query = `*[System[Provider[@Name='Volsnap' or @Name='volsnap'] and (${ids}) and TimeCreated[@SystemTime>='${since.toISOString()}']]]`;
  const { status, stdout } = spawnSync('wevtutil.exe', ['qe', 'System', `/q:${query}`, '/f:xml'], { encoding: 'utf8' });
  return status === 0 ? stdout.split('<Event ').length - 1 : undefined;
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
  let stopped;
  const watch = setInterval(() => {
    const now = free();
    least = Math.min(least, now);
    if (stopped || now >= reserve * GB) return;
    log(`\nABBRUCH: nur noch ${gb(now)} frei, die Reserve von ${reserve} GB ist angebrochen. Der Lauf wird beendet.`);
    stopTree(child, started);
    stopped = Promise.resolve(onStop());
  }, every);
  const code = await new Promise((done, failed) => {
    child.on('error', failed);
    child.on('close', done);
  }).finally(() => clearInterval(watch));
  await stopped;
  const after = free();
  log(`Speicherplatz: ${gb(before)} frei beim Start, ${gb(Math.min(least, after))} im Tiefpunkt, ${gb(after)} am Ende.`);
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
 * watched run, also for tools which that one starts, and there the id of the run. need: GB at the peak; onStop(id):
 * what else to clean up after a stop.
 */
export async function withSpace(need, onStop = () => {}) {
  if (process.env[RUN]) return process.env[RUN];
  const place = claim();
  if (place.heldBy) {
    console.error(`ABBRUCH, nichts gestartet: Gerade baut oder testet ${place.heldBy} (${LOCK}). Schwere Läufe nur nacheinander.`);
    process.exit(NO_SPACE);
  }
  const run = randomUUID();
  // WSLENV names the variables that wsl.exe hands over
  const env = { ...process.env, [RUN]: run, WSLENV: [process.env.WSLENV, `${RUN}/u`].filter(Boolean).join(':') };
  // Ctrl+C reaches the watched run itself; this process waits for it and gives the place back
  process.on('SIGINT', () => {});
  let code;
  try {
    code = await runWatched(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
      need,
      env,
      onStop: async () => {
        stopInWsl(run);
        await closeSandbox(run);
        await onStop(run);
      },
    });
  } finally {
    rmSync(sandboxFile(run), { force: true });
    place.release();
  }
  process.exit(code);
}

if (import.meta.main) {
  const [need, command, ...args] = process.argv.slice(2);
  if (!(Number(need) > 0) || !command) throw new Error('node tools/package/platz.mjs <GB> <Befehl> [Argumente]');
  await withSpace(Number(need));
  const { status, error } = spawnSync(command, args, { stdio: 'inherit' });
  if (error) console.error(`${command} ließ sich nicht starten (${error.code}). Skripte wie npm unter Windows so: cmd /c npm …`);
  process.exit(status ?? 1);
}
