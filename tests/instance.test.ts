import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { acquireLock, inside, processInfo, redirectedHome, releaseLock, runningServer } from '../server/instance.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'lernpilot-instance-'));

describe('nur ein Server je Datenordner', () => {
  it('ohne server.lock läuft keiner', () => {
    expect(runningServer(tmp())).toBeNull();
  });
  it('ein verwaister Eintrag nach einem Absturz blockiert nicht', () => {
    const home = tmp();
    writeFileSync(join(home, 'server.lock'), '999999999');
    expect(runningServer(home)).toBeNull();
    writeFileSync(join(home, 'server.lock'), 'kaputt');
    expect(runningServer(home)).toBeNull();
  });
  it('ein anderes Programm mit derselben Prozessnummer blockiert nicht', () => {
    const home = tmp();
    const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)']);
    writeFileSync(join(home, 'server.lock'), String(other.pid));
    try {
      expect(runningServer(home)).toBeNull();
    } finally {
      other.kill();
    }
  }, 20_000);
  it('ein laufender Tagstep-Server blockiert', () => {
    const home = tmp();
    // only the command line matters: a process started as …/server/main.ts
    const dir = join(tmp(), 'server');
    mkdirSync(dir);
    writeFileSync(join(dir, 'main.ts'), 'setTimeout(() => {}, 30000);');
    const server = spawn(process.execPath, [join(dir, 'main.ts')]);
    writeFileSync(join(home, 'server.lock'), String(server.pid));
    try {
      expect(runningServer(home)).toBe(server.pid);
    } finally {
      server.kill();
    }
  }, 20_000);
  it('nach einem Neustart zählt nur der Prozess, der zur Startzeit in der Sperre passt', () => {
    const home = tmp();
    const dir = join(tmp(), 'server');
    mkdirSync(dir);
    writeFileSync(join(dir, 'main.ts'), 'setTimeout(() => {}, 30000);');
    const server = spawn(process.execPath, [join(dir, 'main.ts')]);
    try {
      const pid = server.pid as number;
      const { started } = processInfo(pid);
      if (process.platform === 'win32') expect(started).toBeGreaterThan(Date.now() - 60_000);
      writeFileSync(join(home, 'server.lock'), JSON.stringify({ pid, started }));
      expect(runningServer(home)).toBe(pid);
      if (started !== null) {
        // the same id, but a process started an hour later: Windows gave the id of a crashed server to another one
        writeFileSync(join(home, 'server.lock'), JSON.stringify({ pid, started: started - 3_600_000 }));
        expect(runningServer(home)).toBeNull();
      }
    } finally {
      server.kill();
    }
  }, 30_000);
  it('die Sperre gilt für jede Schreibweise des Ordners und ersetzt eine verwaiste server.lock', async () => {
    const home = tmp();
    const lock = join(home, 'server.lock');
    writeFileSync(lock, '999999999'); // left behind by a crash
    expect(await acquireLock(home)).toBeNull();
    try {
      expect(JSON.parse(readFileSync(lock, 'utf8')).pid).toBe(process.pid);
      // a second start (here in the same process, through another spelling of the path) does not get it
      const spelling = process.platform === 'win32' ? home.toUpperCase() : home;
      expect(await acquireLock(`${spelling}${sep}`)).toBe(process.pid);
    } finally {
      releaseLock(home);
    }
    expect(existsSync(lock)).toBe(false);
    expect(await acquireLock(home)).toBeNull(); // free again
    writeFileSync(lock, JSON.stringify({ pid: 999999998, started: 1 })); // not ours
    releaseLock(home);
    expect(existsSync(lock)).toBe(true);
  });
  it('ein laufender LernPilot 0.3 (ohne Pipe, nur server.lock) wird erkannt', async () => {
    const home = tmp();
    const dir = join(tmp(), 'server');
    mkdirSync(dir);
    writeFileSync(join(dir, 'main.ts'), 'setTimeout(() => {}, 30000);');
    const old = spawn(process.execPath, [join(dir, 'main.ts')]);
    try {
      writeFileSync(join(home, 'server.lock'), String(old.pid)); // as 0.3 writes it
      expect(await acquireLock(home)).toBe(old.pid);
      expect(readFileSync(join(home, 'server.lock'), 'utf8')).toBe(String(old.pid));
    } finally {
      old.kill();
    }
    await new Promise((resolve) => (old.exitCode !== null ? resolve(0) : old.once('exit', resolve)));
    expect(await acquireLock(home)).toBeNull(); // the pipe was given back, the stale 0.3 lock is replaced
    releaseLock(home);
  }, 30_000);
  it('von vielen gleichzeitigen Starts bekommt genau einer die Sperre, nach einem Absturz ist sie frei', async () => {
    const home = tmp();
    const module = pathToFileURL(join(import.meta.dirname, '..', 'server', 'instance.ts')).href;
    const starter = (hold: number) =>
      spawn(process.execPath, [
        '--input-type=module',
        '-e',
        `const { acquireLock } = await import(${JSON.stringify(module)});
         const other = await acquireLock(${JSON.stringify(home)});
         console.log(other === null ? 'mine' : 'taken');
         setTimeout(() => {}, ${hold});`,
      ]);
    const answer = (p: ReturnType<typeof spawn>) =>
      new Promise<string>((resolve) => p.stdout?.once('data', (d) => resolve(String(d).trim())));
    const starters = Array.from({ length: 6 }, () => starter(20_000));
    try {
      const answers = await Promise.all(starters.map(answer));
      expect(answers.filter((a) => a === 'mine')).toHaveLength(1);
      expect(answers.filter((a) => a === 'taken')).toHaveLength(5);
    } finally {
      for (const p of starters) p.kill('SIGKILL'); // like a crash: nobody gives the lock back
    }
    await Promise.all(
      starters.map((p) => new Promise((resolve) => (p.exitCode !== null ? resolve(0) : p.once('exit', resolve)))),
    );
    expect(await acquireLock(home)).toBeNull();
    releaseLock(home);
  }, 60_000);
  it('der eigene Prozess zählt als laufender Server', () => {
    const home = tmp();
    writeFileSync(join(home, 'server.lock'), String(process.pid));
    // the way Windows checks; with the file lock (Linux) the lock itself counts, see server-mode.test.ts
    expect(runningServer(home, { fileLock: false })).toBe(process.pid);
  });
});

describe('umgeleitete Windows-Datenordner', () => {
  it('liegt-in-Prüfung gilt auch über Laufwerke hinweg', () => {
    const base = tmp();
    expect(inside(base, join(base, 'x'))).toBe(true);
    expect(inside(base, base)).toBe(false);
    expect(inside(base, tmp())).toBe(false);
    if (process.platform === 'win32') expect(inside('D:\\Temp', 'C:\\Users\\a\\AppData\\Local\\LernPilot')).toBe(false);
  });
  const fake = () => {
    const local = tmp();
    const roaming = tmp();
    mkdirSync(join(local, 'Packages', 'Andere.App_1', 'LocalCache', 'Local'), { recursive: true });
    mkdirSync(join(local, 'Packages', 'Claude_x', 'LocalCache', 'Local'), { recursive: true });
    return { local, roaming };
  };
  it('erkennt nichts ohne Umleitung', () => {
    const { local, roaming } = fake();
    expect(redirectedHome(join(local, 'LernPilot'), { localAppData: local, roamingAppData: roaming })).toBeNull();
  });
  it('meldet den Ordner, in dem die Daten wirklich landen', () => {
    const { local, roaming } = fake();
    const layer = join(local, 'Packages', 'Claude_x', 'LocalCache', 'Local');
    const write = (file: string) => writeFileSync(join(layer, file.slice(local.length + 1)), '');
    expect(redirectedHome(join(local, 'LernPilot'), { localAppData: local, roamingAppData: roaming, write })).toBe(
      join(layer, 'LernPilot'),
    );
  });
  it('prüft nichts außerhalb von AppData', () => {
    const { local, roaming } = fake();
    const write = () => {
      throw new Error('darf nicht schreiben');
    };
    expect(redirectedHome(join(tmp(), 'daten'), { localAppData: local, roamingAppData: roaming, write })).toBeNull();
  });
});
