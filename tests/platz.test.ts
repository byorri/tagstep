import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error a plain module
import * as platz from '../tools/package/platz.mjs';

const { claim, closeSandbox, descendants, freeSpace, NO_SPACE, noteSandbox, RESERVE, runWatched, STOP_MARKED } = platz;

const GB = 1024 ** 3;
/** Adds a dot to a file every 20 ms, for a minute. */
const BEAT =
  "setInterval(() => require('fs').appendFileSync(process.argv[1], '.'), 20); setTimeout(() => process.exit(), 60000)";
const WRITE = "require('fs').writeFileSync(process.argv[1], '')";
let dir: string;
let said: string[];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'platz-'));
  said = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Free space as measured one after the other; the last value stays. */
const measured =
  (...values: number[]) =>
  () =>
    (values.length > 1 ? (values.shift() as number) : (values[0] as number)) * GB;
/** Runs code with the given arguments (process.argv from 1 on). */
const node = (code: string, args: string[], o: object) =>
  runWatched(process.execPath, ['-e', code, ...args], {
    need: 5,
    reserve: 10,
    every: 50,
    log: (s: string) => said.push(s),
    ...o,
  });
describe('disk space during builds and tests', () => {
  it('starts nothing unless the run fits next to the reserve', async () => {
    const mark = join(dir, 'lief');
    expect(await node(WRITE, [mark], { free: measured(14.9) })).toBe(NO_SPACE);
    expect(existsSync(mark)).toBe(false);
    expect(said.join()).toContain('14,9 GB frei. Der Lauf braucht 5 GB, und 10 GB bleiben immer frei');
    expect(await node(WRITE, [mark], { free: measured(15) })).toBe(0);
    expect(existsSync(mark)).toBe(true);
  });

  it('stops the run and what it started as soon as the reserve is touched, and nothing else', async () => {
    const beat = join(dir, 'puls');
    const size = (file: string) => statSync(file).size;
    const other = join(dir, 'puls-fremd');
    const bystander = spawn(process.execPath, ['-e', BEAT, other], { stdio: 'ignore' });
    // a child of the run that would go on for a minute
    const code = "require('child_process').spawnSync(process.execPath, ['-e', ...process.argv.slice(1)])";
    let stops = 0;
    const free = () => (existsSync(beat) ? 9.9 : 20) * GB;
    expect(await node(code, [BEAT, beat], { free, onStop: () => stops++ })).toBe(NO_SPACE);
    expect(stops).toBe(1);
    expect(said.join()).toContain('nur noch 9,9 GB frei');
    await sleep(200);
    const [own, foreign] = [size(beat), size(other)];
    await sleep(300);
    expect(size(beat)).toBe(own);
    expect(size(other)).toBeGreaterThan(foreign);
    bystander.kill();
  });

  it('takes only what started after its parent for a child of the run', () => {
    const p = (pid: number, parent: number, start: number) => ({ pid, parent, start });
    const known = new Map([[100, 1000]]);
    const list = [
      p(100, 1, 1000),
      p(300, 200, 1020), // started by the child
      p(200, 100, 1010),
      p(400, 100, 500), // its parent had the number 100 before the run
      p(500, 400, 1030),
      p(600, 1, 1040),
    ];
    expect(descendants(list, known).sort()).toEqual([200, 300]);
    // 200 has ended and its number went to a stranger, which started 700; 800 comes from 300
    const later = [p(300, 200, 1020), p(200, 1, 2000), p(700, 200, 2010), p(800, 300, 1050)];
    expect(descendants(later, known)).toEqual([800]);
  });

  it.skipIf(process.platform !== 'linux')('ends in WSL only processes that carry the id of the run', async () => {
    const run = (id?: string) =>
      spawn('sleep', ['60'], { env: { ...process.env, ...(id && { LERNPILOT_LAUF: id }) }, stdio: 'ignore' });
    const [own, longer, none] = [run('lauf-1'), run('lauf-12'), run()];
    await sleep(100);
    spawnSync('sh', ['-s', 'LERNPILOT_LAUF=lauf-1'], { input: STOP_MARKED });
    await sleep(100);
    expect([own, longer, none].map((c) => c.signalCode)).toEqual(['SIGTERM', null, null]);
    for (const c of [longer, none]) c.kill();
  });

  // wsb.exe played by a script: `list` prints the ids in a file, `stop --id` takes one out
  it.skipIf(process.platform === 'win32')('closes the sandbox of the run and no other', async () => {
    const [own, foreign] = ['d6735839-0905-4c7e-b8e7-aa4603c80c45', '0b2f3c1e-1111-4222-8333-444455556666'];
    const open = join(dir, 'offen');
    writeFileSync(
      join(dir, 'wsb.exe'),
      '#!/bin/sh\nf=$(dirname "$0")/offen\nif [ $1 = list ]; then cat "$f"; else grep -v "$3" "$f" >"$f.neu"; mv "$f.neu" "$f"; fi\n',
    );
    chmodSync(join(dir, 'wsb.exe'), 0o755);
    vi.stubEnv('PATH', `${dir}${delimiter}${process.env.PATH}`);
    vi.stubEnv('LERNPILOT_LAUF', 'probe');
    try {
      writeFileSync(open, `${foreign}\r\n`);
      await closeSandbox(); // the run opened none
      expect(readFileSync(open, 'utf8')).toContain(foreign);
      noteSandbox(own);
      writeFileSync(open, `${foreign}\r\n${own}\r\n`);
      await closeSandbox();
      expect(readFileSync(open, 'utf8')).toBe(`${foreign}\r\n`);
      // stopped before the id was known: it waits for the one that is opening
      noteSandbox();
      writeFileSync(open, '');
      setTimeout(() => writeFileSync(open, `${own}\r\n`), 300);
      await closeSandbox();
      expect(readFileSync(open, 'utf8')).toBe('');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('passes on the exit code and names the lowest point', async () => {
    expect(await node('setTimeout(() => process.exit(7), 400)', [], { free: measured(30, 12, 25) })).toBe(7);
    expect(said.join()).toContain('30,0 GB frei beim Start, 12,0 GB im Tiefpunkt, 25,0 GB am Ende');
  });

  it('keeps 30 GB free and reads real drives', () => {
    expect(RESERVE).toBeGreaterThanOrEqual(30);
    expect(freeSpace(dir)).toBeGreaterThan(0);
  });

  it('refuses any command from the command line that does not fit', () => {
    const mark = join(dir, 'lief');
    const args = ['tools/package/platz.mjs', '1000000', process.execPath, '-e', WRITE, mark];
    for (let i = 0; i < 2; i++) {
      const { status, stderr } = spawnSync(process.execPath, args, { encoding: 'utf8' });
      expect(stderr).toContain('ABBRUCH, nichts gestartet');
      expect(stderr).toContain('Der Lauf braucht 1000000 GB');
      expect(status).toBe(NO_SPACE);
    }
    expect(existsSync(mark)).toBe(false);
  });

  it('lets one heavy run work at a time, and takes over from one that is gone', () => {
    const file = join(dir, 'lauf.pid');
    const first = claim(file);
    expect(claim(file).heldBy).toBe(`Prozess ${process.pid}`);
    first.release?.();
    const second = claim(file);
    expect(second.release).toBeDefined();
    second.release?.();
    writeFileSync(file, '999999999');
    expect(claim(file).release).toBeDefined();
  });
});
