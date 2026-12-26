// Starts the install test in Windows Sandbox: node tools/package/sandbox/run.mjs [old-setup new-setup]
// (setups from release/ or LERNPILOT_RELEASE); with --update the update test of test-update.ps1 instead, on the
// packages of update-testpakete.mjs: LERNPILOT_RELEASE=release/update-test/pkg node tools/package/sandbox/run.mjs --update
// with --fenster [setup] the setup page by page and the app window with hung scripts (test-fenster.ps1)
// with --kanalwechsel <old setup> <new setup> [folder] the change to the public update channel with the packages meant for
// users (test-kanalwechsel.ps1); paths below release/, folder: where the signed manifest lies when not next to the setup
// Writes release/sandbox/test.wsb (host paths are only known here) and opens it through explorer.exe, so the sandbox
// does not belong to the calling process. Results: release/sandbox/out/ergebnis.txt; the sandbox shuts down at the end.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
// LERNPILOT_RELEASE: another folder with the setups (when a previous sandbox still holds release/ open)
const release = process.env.LERNPILOT_RELEASE ?? join(ROOT, 'release');
const out = join(release, 'sandbox', 'out');
const change = process.argv[2] === '--kanalwechsel' ? process.argv.slice(3) : undefined;
if (change && change.length < 2) throw new Error('--kanalwechsel <altes Setup> <neues Setup> [Ordner des Manifests]');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const special = { '--update': 'test-update.ps1', '--fenster': 'test-fenster.ps1' }[process.argv[2]];
const [oldSetup, newSetup] = process.argv.slice(2);
const script = special ?? 'test-install.ps1';
const params = !newSetup || script === 'test-update.ps1' ? '' : special ? ` -New ${newSetup}` : ` -Old ${oldSetup} -New ${newSetup}`;
mkdirSync(join(release, 'sandbox'), { recursive: true });
const command = change ? `test-kanalwechsel.ps1 -Old ${change[0]} -New ${change[1]}${change[2] ? ` -Manifest ${change[2]}` : ''}` : `${script}${params}`;
const wsb = join(release, 'sandbox', 'test.wsb');
writeFileSync(
  wsb,
  `<Configuration>
  <Networking>${change ? 'Enable' : 'Disable'}</Networking>
  <MappedFolders>
    <MappedFolder><HostFolder>${release}</HostFolder><SandboxFolder>C:\\pkg</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>${join(ROOT, 'tools', 'package', 'sandbox')}</HostFolder><SandboxFolder>C:\\test</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>${out}</HostFolder><SandboxFolder>C:\\out</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder>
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
console.log(`Sandbox gestartet; Ergebnis in ${join(out, 'ergebnis.txt')}`);
