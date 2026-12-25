import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('names every outside address of the server in the architecture overview', () => {
  const sources = readdirSync('server', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  const code = sources.map((f) => readFileSync(`server/${f}`, 'utf8')).join('\n');
  const hosts = new Set(code.match(/\b(?:[a-z-]+\.)*github(?:usercontent)?\.com\b/g));
  for (const [, host] of code.matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]{2,})/g)) hosts.add(host ?? '');
  expect(hosts.size).toBeGreaterThan(3);

  const text = readFileSync('docs/ARCHITEKTUR.md', 'utf8');
  const section = text.slice(text.indexOf('Verbindungen nach außen'));
  expect([...hosts].filter((host) => !section.includes(`\`${host}\``))).toEqual([]);
});
