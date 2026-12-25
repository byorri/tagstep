import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('names the licence of every package in LIZENZHINWEISE.md, so a new one gets looked at', () => {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as {
    packages: Record<string, { license?: string }>;
  };
  const licences = new Set(
    Object.entries(lock.packages).flatMap(([path, p]) => (path ? [p.license ?? `fehlt: ${path}`] : [])),
  );
  const table = readFileSync('LIZENZHINWEISE.md', 'utf8').matchAll(/^\| (.+?) \|/gm);
  const named = new Set([...table].flatMap(([, cell = '']) => cell.split(', ')));
  expect([...licences].filter((l) => !named.has(l))).toEqual([]);
});
