// ADR 0013: people read "Tagstep"; "LernPilot" is left only where an installed version, its data or its history needs it.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { PRODUCT } from '../shared/product.ts';

const PLACES = [
  'server',
  'shared',
  'web',
  'docker',
  'scripts',
  'tools/package',
  'tools/windows/install.ps1',
  'tools/licenses.ts',
  'vite.config.ts',
  'Dockerfile',
  'install-lernpilot.cmd',
  'start-lernpilot.cmd',
  'README.md',
  'SECURITY.md',
  'LIZENZHINWEISE.md',
  'CODE_GUIDELINES.md',
  'INSTALLATION.md',
  'INSTALLATION-DOCKER.md',
  'INSTALLATION-WINDOWS.md',
  'UPDATE-UND-SICHERUNG.md',
  'docs/ARCHITEKTUR.md',
];

const KEPT = [
  /LernPilot\.exe/, // program file: pinned shortcuts and the way back to beta.3 point to it
  /Programs\\+LernPilot/, // program folder: an update replaces the program where it is
  /LernPilotApp/, // data folder of the Windows app
  /(LOCALAPPDATA%?|Local)\\+LernPilot/, // data folder of an installation from the source
  /join\(base, 'LernPilot'\)/, // the same in server/config.ts
  /LernPilot-Server/, // autostart entry of an installation from the source
  /LernPilot-Sicherung/, // first line of a backup, older versions look for it
  /LernPilot-Setup-(0\.7\.0-beta\.[123]|<Version>)\.exe/, // setups published under the old name
  /LernPilot(-Setup)?\.(lnk|url)/, // shortcuts of the old name, removed by the update
  /LernPilot 0\.\d/, // an earlier version by its name of that time
  /(hieß|heißt|Aus) .*LernPilot|„?LernPilot“? (entfernen|schon installiert|jetzt Tagstep)/, // says that the name changed
  /Programmordner `LernPilot`/,
];

const files = (path: string): string[] =>
  statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => files(join(path, name))) : [path];

it('shows the old name only where ADR 0013 keeps it', () => {
  const left = PLACES.flatMap(files)
    // the installer tests go from LernPilot to Tagstep and back, so they name both
    .filter((file) => !/\.(png|ico|woff2?)$/.test(file) && !/[\\/]sandbox[\\/]/.test(file))
    .flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) =>
          KEPT.reduce((rest, kept) => rest.replaceAll(new RegExp(kept, 'g'), ''), line).includes('LernPilot'),
        )
        .map((line) => `${file}: ${line.trim()}`),
    );
  expect(left).toEqual([]);
});

it('keeps what installed versions recognise the product by', () => {
  expect(PRODUCT).toMatchObject({
    name: 'Tagstep',
    license: 'AGPL-3.0-only',
    exeName: 'LernPilot',
    dataFolder: 'LernPilotApp',
    appId: '8221321B-4196-49A9-95B6-C7CF1777452E',
  });
  const compose = readFileSync('docker/docker-compose.yml', 'utf8');
  expect(compose).toMatch(/^name: lernpilot$/m);
  expect(compose).toContain('lernpilot-data:/data');
  expect(compose).toContain('lernpilot:beta');
  expect(readFileSync('web/src/local.ts', 'utf8')).toContain("DB_NAME = 'lernpilot'");
  expect(JSON.parse(readFileSync('web/public/manifest.webmanifest', 'utf8')).id).toBe('/');
});

/** width and height as written in the file */
const pngSize = (png: Buffer) => `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;

it('ships the Tagstep mark in every size the browser and Windows ask for', () => {
  const { icons } = JSON.parse(readFileSync('web/public/manifest.webmanifest', 'utf8')) as {
    icons: { src: string; sizes: string }[];
  };
  expect(icons.length).toBeGreaterThan(2);
  for (const { src, sizes } of icons) expect(pngSize(readFileSync(join('web/public', src))), src).toBe(sizes);
  expect(pngSize(readFileSync('web/public/apple-touch-icon.png'))).toBe('180x180');
  // the colours of the mark; the icon before Tagstep had others
  expect(readFileSync('web/public/favicon.svg', 'utf8').toUpperCase()).toContain('#0A6B73');
  const ico = readFileSync('tools/package/launcher/tagstep.ico');
  const widths = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + i * 16] || 256);
  expect(widths).toEqual(expect.arrayContaining([16, 32, 48, 256]));
});

it('carries the unabridged licence text', () => {
  const text = readFileSync('LICENSE', 'utf8');
  expect(text).toContain('GNU AFFERO GENERAL PUBLIC LICENSE');
  expect(text).toContain('13. Remote Network Interaction');
  expect(text).toContain('END OF TERMS AND CONDITIONS');
  expect(JSON.parse(readFileSync('package.json', 'utf8')).license).toBe(PRODUCT.license);
});
