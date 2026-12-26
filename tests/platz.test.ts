import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error a plain module
import { claim, freeSpace, NO_SPACE, RESERVE, runWatched } from '../tools/package/platz.mjs';

const GB = 1024 ** 3;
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

  it('stops the run and what it started as soon as the reserve is touched', async () => {
    const beat = join(dir, 'puls');
    // a child of the run that would go on for a minute
    const inner =
      "setInterval(() => require('fs').appendFileSync(process.argv[1], '.'), 20); setTimeout(() => process.exit(), 60000)";
    const code = "require('child_process').spawnSync(process.execPath, ['-e', ...process.argv.slice(1)])";
    let stops = 0;
    const free = () => (existsSync(beat) ? 9.9 : 20) * GB;
    expect(await node(code, [inner, beat], { free, onStop: () => stops++ })).toBe(NO_SPACE);
    expect(stops).toBe(1);
    expect(said.join()).toContain('nur noch 9,9 GB frei');
    await sleep(200);
    const { size } = statSync(beat);
    await sleep(300);
    expect(statSync(beat).size).toBe(size);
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
