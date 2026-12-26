// Starts the install test in Windows Sandbox: node tools/package/sandbox/run.mjs [old-setup new-setup]
// (setups from release/ or LERNPILOT_RELEASE); with --update the update test of test-update.ps1 instead, on the
// packages of update-testpakete.mjs: LERNPILOT_RELEASE=release/update-test/pkg node tools/package/sandbox/run.mjs --update
// with --fenster [setup] the setup page by page and the app window with hung scripts (test-fenster.ps1)
// with --signatur the rehearsal of the Windows code signature with a throwaway certificate (test-signatur.ps1), on the
// staging folder that build.mjs left in the release folder
// with --kanalwechsel <old setup> <new setup> [folder] the change to the public update channel with the packages meant for
// users (test-kanalwechsel.ps1); paths below release/, folder: where the signed manifest lies when not next to the setup
// Writes release/sandbox/test.wsb (host paths are only known here) and opens it through explorer.exe, so the sandbox
// does not belong to the calling process. Waits until the sandbox has shut down and ends with 0 when no step failed;
// results: release/sandbox/out/ergebnis.txt. When disk space runs short, or on Ctrl+C, the sandbox is closed.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { withSpace } from '../platz.mjs';
import { setupScript } from '../setup-script.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
// LERNPILOT_RELEASE: another folder with the setups (when a previous sandbox still holds release/ open)
const release = process.env.LERNPILOT_RELEASE ?? join(ROOT, 'release');
const out = join(release, 'sandbox', 'out');
const change = process.argv[2] === '--kanalwechsel' ? process.argv.slice(3) : undefined;
if (change && change.length < 2) throw new Error('--kanalwechsel <altes Setup> <neues Setup> [Ordner des Manifests]');
// the ids of the running sandboxes; the process names also stay without an open one
const sandboxes = () => execFileSync('wsb.exe', ['list'], { encoding: 'utf8' }).match(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/gi) ?? [];
const closeSandbox = () => {
  for (const id of sandboxes()) spawnSync('wsb.exe', ['stop', '--id', id], { stdio: 'ignore' });
};
if (sandboxes().length) throw new Error('Es läuft schon eine Windows-Sandbox; erst schließen');
await withSpace(3, closeSandbox);
for (const signal of ['SIGINT', 'SIGHUP']) {
  process.on(signal, () => {
    closeSandbox();
    process.exit(130);
  });
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const special = { '--update': 'test-update.ps1', '--fenster': 'test-fenster.ps1', '--signatur': 'test-signatur.ps1' }[process.argv[2]];
const [oldSetup, newSetup] = process.argv.slice(2);
const script = special ?? 'test-install.ps1';
let params = !newSetup || script === 'test-update.ps1' ? '' : special ? ` -New ${newSetup}` : ` -Old ${oldSetup} -New ${newSetup}`;
mkdirSync(join(release, 'sandbox'), { recursive: true });
const readOnly = [
  [release, 'C:\\pkg'],
  [join(ROOT, 'tools', 'package', 'sandbox'), 'C:\\test'],
];
if (script === 'test-signatur.ps1') {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const stage = join(release, `staging-${version}`);
  if (!existsSync(stage)) throw new Error(`fehlt: ${stage} (zuerst tools/package/build.mjs)`);
  const product = JSON.parse(readFileSync(join(stage, 'product.json'), 'utf8'));
  const iss = setupScript({ product, version, stage: 'C:\\work\\staging', assets: 'C:\\package', signed: true });
  writeFileSync(join(release, 'sandbox', 'signatur.iss'), `\uFEFF${iss}`);
  const inno = process.env.ISCC ? dirname(process.env.ISCC) : join(process.env.LOCALAPPDATA, 'Programs', 'Inno Setup 6');
  readOnly.push([join(ROOT, 'tools', 'package'), 'C:\\package'], [inno, 'C:\\inno']);
  params = ` -Version ${version}`;
}
const command = change ? `test-kanalwechsel.ps1 -Old ${change[0]} -New ${change[1]}${change[2] ? ` -Manifest ${change[2]}` : ''}` : `${script}${params}`;
const wsb = join(release, 'sandbox', 'test.wsb');
writeFileSync(
  wsb,
  `<Configuration>
  <Networking>${change ? 'Enable' : 'Disable'}</Networking>
  <MappedFolders>
${readOnly.map(([host, box]) => `    <MappedFolder><HostFolder>${host}</HostFolder><SandboxFolder>${box}</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>\n`).join('')}    <MappedFolder><HostFolder>${out}</HostFolder><SandboxFolder>C:\\out</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder>
  </MappedFolders>
  <LogonCommand><Command>powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\\test\\${command}</Command></LogonCommand>
</Configuration>
`,
);
// explorer.exe returns 1 even when it opened the file
try {
  execFileSync('explorer.exe', [wsb]);
} catch (e) {
  if (e.status !== 1) throw e;
}
const report = join(out, 'ergebnis.txt');
console.log(`Sandbox gestartet; Ergebnis in ${report}`);
for (const since = Date.now(); !sandboxes().length; await sleep(1000)) {
  if (Date.now() - since > 180_000) throw new Error('die Sandbox erscheint nach drei Minuten nicht in „wsb list“');
}
while (sandboxes().length) await sleep(5000);
const end = existsSync(report) ? /^.*(?:FERTIG|ABBRUCH).*$/m.exec(readFileSync(report, 'utf8'))?.[0] : undefined;
console.log(end ?? 'Sandbox geschlossen, ohne dass der Test zu Ende war');
process.exit(/FERTIG, Fehler: 0\s*$/.test(end ?? '') ? 0 : 1);
