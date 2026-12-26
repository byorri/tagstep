// Builds the Windows setup (ADR 0007, names ADR 0013): node tools/package/build.mjs [--out <folder>]
//
// Only committed files go in (git archive HEAD), so nothing personal from the working copy can slip in, and the tree
// must be clean, because dist/ is built from it. Before the setup is compiled, the staging folder is scanned for
// personal data; one hit stops the build.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMA_VERSION } from '../../server/db.ts';
import { windowsVault } from '../../server/windowsVault.ts';
import { SOURCE_URL } from '../../shared/product.ts';
import { mplArchive } from '../licenses.ts';
import { contentList, sumsFor } from '../release/lib.mjs';
import { buildMplSources } from './mpl-quellen.mjs';
import { scan, withoutNotice } from './privacy.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const OUT = resolve(arg('--out') ?? join(ROOT, 'release'));
const product = JSON.parse(readFileSync(join(ROOT, 'product.json'), 'utf8'));
const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const NODE_LICENSE = join(ROOT, 'tools', 'package', `node-${process.version}-LICENSE.txt`);
const ICON = join(ROOT, 'tools', 'package', 'launcher', 'tagstep.ico');
/** Pictures of the setup in both sizes; Inno Setup picks by the display's scaling and enlarges the bigger one beyond it. */
const wizardPicture = (name) => ['1x', '2x'].map((size) => join(ROOT, 'tools', 'package', 'setup-bilder', `${name}-${size}.png`)).join(',');
const CSC = join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const ISCC = process.env.ISCC ?? join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Inno Setup 6', 'ISCC.exe');
// Prepared Authenticode signing (ADR 0009), unused while there is no certificate:
// LERNPILOT_SIGNTOOL is a command with $f for the file, e.g. signtool sign /fd sha256 /tr <tsa> /td sha256 /sha1 <thumb> $f
const SIGNTOOL = process.env.LERNPILOT_SIGNTOOL;

const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', ...opts });
const step = (text) => console.log(`\n== ${text}`);
const die = (text) => {
  console.error(`\nABBRUCH: ${text}`);
  process.exit(1);
};

for (const [file, what] of [
  [NODE_LICENSE, `Lizenztext für Node ${process.version} (von github.com/nodejs/node, Tag ${process.version})`],
  [CSC, 'C#-Compiler des .NET Framework 4'],
  [ISCC, 'Inno Setup 6 (oder ISCC=<Pfad>)'],
])
  if (!existsSync(file)) die(`fehlt: ${what}: ${file}`);
// untracked files count too: web/public goes into dist as it is (ignored folders like release/ do not show here)
const dirty = run('git', ['status', '--porcelain']).trim();
if (dirty) die(`nicht eingecheckte oder neue Dateien:\n${dirty}`);
// ignored files would also reach the bundle (Vite reads web/ from disk)
const ignored = run('git', ['ls-files', '-o', '-i', '--exclude-standard', 'web', 'shared']).trim();
if (ignored) die(`ignorierte Dateien in web/ oder shared/:\n${ignored}`);
const commit = run('git', ['rev-parse', 'HEAD']).trim();
const revision = commit.slice(0, 7);

const STAGE = join(OUT, `staging-${version}`);
const APP = join(STAGE, 'app');
step(`${product.name} ${version} (${revision}) nach ${STAGE}`);
rmSync(STAGE, { recursive: true, force: true });
mkdirSync(APP, { recursive: true });

step('Quelltext aus git (HEAD)');
const files = run('git', ['ls-tree', '-r', '--name-only', 'HEAD', '--', 'server', 'shared', 'scripts/restore.ts', 'package.json', 'package-lock.json', 'product.json'])
  .split('\n')
  .filter(Boolean);
for (const f of files) {
  mkdirSync(dirname(join(APP, f)), { recursive: true });
  writeFileSync(join(APP, f), execFileSync('git', ['show', `HEAD:${f}`], { cwd: ROOT, maxBuffer: 64 << 20 }));
}
console.log(`${files.length} Dateien`);

step('Eigener Quelltext: keine E-Mail-Adressen oder privaten Adressen');
const sourceHits = scanSources();
if (sourceHits.length) die(`im Quelltext:\n${sourceHits.join('\n')}`);
console.log('keine Treffer');

step('Oberfläche neu bauen');
run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], { shell: true, stdio: 'inherit' });
cpSync(join(ROOT, 'dist'), join(APP, 'dist'), { recursive: true });

step('Laufzeitpakete (npm ci --omit=dev)');
execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
  cwd: APP,
  stdio: 'inherit',
  shell: true,
});

step(`Node ${process.version} und Lizenzen`);
mkdirSync(join(STAGE, 'runtime'));
copyFileSync(process.execPath, join(STAGE, 'runtime', 'node.exe'));
mkdirSync(join(STAGE, 'LIZENZEN'));
copyFileSync(NODE_LICENSE, join(STAGE, 'LIZENZEN', 'Node.js.txt'));
copyFileSync(join(APP, 'dist', 'lizenzen.txt'), join(STAGE, 'LIZENZEN', 'Software-Dritter.txt'));
// setup and uninstaller are Inno Setup programs; its licence asks to keep its notices with them
copyFileSync(join(dirname(ISCC), 'license.txt'), join(STAGE, 'LIZENZEN', 'Inno Setup.txt'));
writeFileSync(
  join(STAGE, 'LIZENZEN', `${product.name}.txt`),
  [
    `${product.name} ${version}`,
    product.copyright,
    '',
    `${product.name} ist freie Software unter der GNU Affero General Public License, Version 3 (${product.license}), ohne jede`,
    `Gewährleistung. Der vollständige Text steht unten. ${SOURCE_URL ? `Quellcode: ${SOURCE_URL}` : 'Das öffentliche Repository mit dem Quellcode folgt.'}`,
    '',
    'Nicht unter dieser Lizenz stehen Node.js (Node.js.txt) und die in Software-Dritter.txt genannten Pakete. Setup und',
    'Deinstallation nutzen Inno Setup (Inno Setup.txt).',
    '',
    '='.repeat(78),
    '',
    readFileSync(join(ROOT, 'LICENSE'), 'utf8'),
  ]
    .join('\n')
    .replaceAll('\n', '\r\n'),
);
writeFileSync(join(STAGE, 'product.json'), JSON.stringify({ ...product, version, revision }, null, 2));

step(`Starter (${product.exeName}.exe)`);
const gen = join(OUT, 'ProductInfo.cs');
const cs = (s) => JSON.stringify(s);
writeFileSync(
  gen,
  `\uFEFF// generated from product.json\n[assembly: System.Reflection.AssemblyTitle(${cs(product.name)})]\n[assembly: System.Reflection.AssemblyProduct(${cs(product.name)})]\n[assembly: System.Reflection.AssemblyCopyright(${cs(product.copyright)})]\nstatic class ProductInfo {\n  public const string Name = ${cs(product.name)};\n  public const string Version = ${cs(version)};\n  public const string AppId = ${cs(product.appId)};\n  public const string DataFolder = ${cs(product.dataFolder)};\n}\n`,
);
run(CSC, [
  '-nologo',
  '-target:winexe',
  '-optimize+',
  `-out:${join(STAGE, `${product.exeName}.exe`)}`,
  `-win32icon:${ICON}`,
  '-r:System.Windows.Forms.dll',
  '-r:System.Drawing.dll',
  '-r:System.Management.dll',
  '-r:System.Security.dll',
  join(ROOT, 'tools', 'package', 'launcher', 'Starter.cs'),
  gen,
]);
rmSync(gen);
// the server keeps the GitHub sign-in through the starter (DPAPI)
const vault = windowsVault(join(STAGE, `${product.exeName}.exe`));
if (vault.unprotect(vault.protect('Prüfung')) !== 'Prüfung') die('Starter: Datenschutz (DPAPI) liefert nicht denselben Text.');
if (SIGNTOOL) signFile(join(STAGE, `${product.exeName}.exe`));
// the shortcuts take their icon from this file: Windows remembers the icon of a program by its path, so after an update they
// would keep showing the one from before the rename (ADR 0013)
copyFileSync(ICON, join(STAGE, 'tagstep.ico'));

step('Prüfung auf persönliche Daten');
const hits = scan(STAGE);
if (hits.length) die(`persönliche Daten im Paket:\n${hits.slice(0, 40).join('\n')}`);
console.log('keine Treffer');

step('Setup (Inno Setup)');
const iss = join(OUT, 'setup.iss');
writeFileSync(iss, `\uFEFF${setupScript(STAGE)}`);
run(ISCC, ['/Q', `/O${OUT}`, ...(SIGNTOOL ? [`/Slpsign=${SIGNTOOL}`] : []), iss], { stdio: 'inherit' });
rmSync(iss);
const setupName = `${product.name}-Setup-${version}.exe`;
const setup = join(OUT, setupName);
const sum = createHash('sha256').update(readFileSync(setup)).digest('hex');
writeFileSync(`${setup}.sha256`, `${sum}  ${setupName}\n`);

step('Quellcode der MPL-Pakete');
const mplName = mplArchive(version);
const mpl = await buildMplSources({
  root: ROOT,
  version,
  notices: readFileSync(join(APP, 'dist', 'lizenzen.txt'), 'utf8'),
  archive: join(OUT, mplName),
  cache: join(dirname(OUT), 'quellen-cache'), // next to the release folder, as for the Docker base
});
console.log(mpl.map((p) => `${p.name} ${p.version}`).join('\n'));

step('Release-Dateien (ADR 0009)');
// inhalt.json: what was packed, to compare a CI build with a local one; release-info.json: what freigeben checks
writeFileSync(join(OUT, 'inhalt.json'), `${JSON.stringify(contentList(STAGE), null, 1)}\n`);
writeFileSync(
  join(OUT, 'release-info.json'),
  `${JSON.stringify({ version, appId: product.appId, commit, schema: SCHEMA_VERSION, setup: setupName, setupSize: statSync(setup).size, node: process.version }, null, 2)}\n`,
);
writeFileSync(join(OUT, 'SHA256SUMS'), sumsFor(OUT, [setupName, 'release-info.json', 'inhalt.json', mplName]));

step('Signaturen der Programmdateien');
const signatures = authenticode([setup, join(STAGE, `${product.exeName}.exe`), join(STAGE, 'runtime', 'node.exe')]);
for (const s of signatures) console.log(`${s.Status.padEnd(10)} ${s.Subject || '-'}  ${relative(OUT, s.Path)}`);
const node = signatures[2];
if (node.Status !== 'Valid' || !/OpenJS Foundation/.test(node.Subject)) die('node.exe ist nicht gültig von der OpenJS Foundation signiert.');
if (SIGNTOOL && signatures.slice(0, 2).some((s) => s.Status !== 'Valid')) die('Signieren war eingeschaltet, aber nicht alle eigenen Programme sind gültig signiert.');
if (!SIGNTOOL) console.log('Hinweis: Setup und Starter sind unsigniert (Codesignierung zurückgestellt). Smart App Control blockiert sie.');
console.log(`\nfertig: ${setup}\nSHA-256 ${sum}\n${(statSync(setup).size / 1048576).toFixed(1)} MB`);

/** Signs one file with LERNPILOT_SIGNTOOL ($f = quoted file name, as in Inno's SignTool). */
function signFile(file) {
  execFileSync(SIGNTOOL.replaceAll('$f', `"${file}"`), { shell: true, stdio: 'inherit' });
}

/** Authenticode status of files, read through Windows' own Get-AuthenticodeSignature. */
function authenticode(paths) {
  const list = paths.map((p) => `'${p.replace(/'/g, "''")}'`).join(',');
  const ps = `@(${list}) | ForEach-Object { $s = Get-AuthenticodeSignature -LiteralPath $_; [pscustomobject]@{ Path = $_; Status = [string]$s.Status; Subject = [string]$s.SignerCertificate.Subject } } | ConvertTo-Json -Compress`;
  const out = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
  return [JSON.parse(out)].flat();
}

/** The app's own files that end up in dist/assets bundled with third-party code, checked before bundling. */
function scanSources() {
  const own = [/[\w.+-]+@[\w-]+\.[a-z]{2,}/i, /\b100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/, /\b192\.168\.\d{1,3}\.\d{1,3}\b/];
  const hits = [];
  for (const f of run('git', ['ls-files', 'web', 'shared', 'server', 'product.json']).split('\n').filter(Boolean)) {
    if (/\.(png|ico|webp|jpe?g|woff2?)$/i.test(f)) continue;
    const text = withoutNotice(readFileSync(join(ROOT, f), 'utf8'));
    for (const re of own) if (re.test(text)) hits.push(`${f}: ${text.match(re)?.[0]}`);
  }
  return hits;
}

function setupScript(stage) {
  return `; generated by tools/package/build.mjs from product.json
#define AppName "${product.name}"
#define AppVersion "${version}"
#define Publisher "${product.publisher}"
#define ExeName "${product.exeName}.exe"
#define DataFolder "${product.dataFolder}"

[Setup]
AppId={{${product.appId}}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#Publisher}
AppCopyright=${product.copyright} (${product.license})
VersionInfoVersion=${version.replace(/-.*/, '')}.0
VersionInfoProductVersion=${version.replace(/-.*/, '')}.0
VersionInfoTextVersion={#AppVersion}
; the folder keeps its first name, so new and updated installations look the same (ADR 0013)
DefaultDirName={localappdata}\\Programs\\${product.exeName}
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
OutputBaseFilename={#AppName}-Setup-{#AppVersion}
SetupIconFile=${ICON}
UninstallDisplayIcon={app}\\tagstep.ico
UninstallDisplayName={#AppName}
Compression=lzma2/max
SolidCompression=yes
; light or dark like Windows itself; the large picture stands on the first and the last page only
WizardStyle=modern dynamic
WizardImageFile=${wizardPicture('seite-hell')}
WizardImageFileDynamicDark=${wizardPicture('seite-dunkel')}
WizardSmallImageFile=${wizardPicture('zeichen')}
; without this line the dark design falls back to Inno's own picture
WizardSmallImageFileDynamicDark=${wizardPicture('zeichen')}
CloseApplications=no
SetupLogging=yes
${SIGNTOOL ? 'SignTool=lpsign\nSignedUninstaller=yes\nSignToolRetryCount=2\n' : ''}
[Languages]
Name: "de"; MessagesFile: "compiler:Languages\\German.isl"

[Tasks]
Name: "desktopicon"; Description: "Verknüpfung auf dem Desktop"; GroupDescription: "Zusätzlich:"
Name: "autostart"; Description: "Beim Anmelden an Windows im Hintergrund starten"; GroupDescription: "Zusätzlich:"; Flags: unchecked

[InstallDelete]
; the program folder is replaced as a whole, so no file of an older version stays behind; the data are elsewhere
Type: filesandordirs; Name: "{app}\\app"
Type: filesandordirs; Name: "{app}\\runtime"
Type: filesandordirs; Name: "{app}\\LIZENZEN"
; shortcuts from before the rename (up to 0.7.0-beta.3); the tasks chosen then create them again under the new name
Type: files; Name: "{userprograms}\\LernPilot.lnk"
Type: files; Name: "{userdesktop}\\LernPilot.lnk"
Type: files; Name: "{userstartup}\\LernPilot.lnk"

[Files]
Source: "${stage}\\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{userprograms}\\{#AppName}"; Filename: "{app}\\{#ExeName}"; IconFilename: "{app}\\tagstep.ico"
Name: "{userdesktop}\\{#AppName}"; Filename: "{app}\\{#ExeName}"; IconFilename: "{app}\\tagstep.ico"; Tasks: desktopicon
Name: "{userstartup}\\{#AppName}"; Filename: "{app}\\{#ExeName}"; IconFilename: "{app}\\tagstep.ico"; Parameters: "--hintergrund"; Tasks: autostart

[Run]
Filename: "{app}\\{#ExeName}"; Description: "{#AppName} jetzt starten"; Flags: nowait postinstall skipifsilent
; an update from the app (ADR 0011) runs silently with /NEUSTART and opens the app again afterwards
Filename: "{app}\\{#ExeName}"; Flags: nowait; Check: Neustart

[Code]
var
  UpdateDone: Boolean;

function Neustart: Boolean;
begin
  Result := Pos('/NEUSTART', Uppercase(GetCmdTail)) > 0;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then UpdateDone := True;
end;

// an update from the app that did not finish (cancelled, refused, a file locked) must not leave the user without
// the app: start the version that is there again; it reports that the update did not complete
procedure DeinitializeSetup;
var
  Code: Integer;
begin
  if Neustart and not UpdateDone and FileExists(ExpandConstant('{app}\\{#ExeName}')) then
    Exec(ExpandConstant('{app}\\{#ExeName}'), '', '', SW_SHOWNORMAL, ewNoWait, Code);
end;

function DataDir: String;
begin
  Result := ExpandConstant('{localappdata}\\{#DataFolder}');
end;

// a running instance is asked to stop (it closes the database and writes a last backup) before files are replaced
// fails closed: files are replaced or removed only when no instance runs any more (its named mutex is gone)
function StopRunning: Boolean;
var
  Code: Integer;
  Exe: String;
begin
  Exe := ExpandConstant('{app}\\{#ExeName}');
  if FileExists(Exe) then
    Exec(Exe, '--beenden', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Result := not CheckForMutexes('Local\\${product.appId}-starter');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not StopRunning then
    Result := '{#AppName} ließ sich nicht beenden. Bitte über das Symbol im Infobereich beenden und das Setup erneut starten.';
end;

function InitializeUninstall: Boolean;
begin
  Result := StopRunning;
  if not Result then
    SuppressibleMsgBox('{#AppName} ließ sich nicht beenden. Bitte über das Symbol im Infobereich beenden und die Deinstallation erneut starten.', mbError, MB_OK, IDOK);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and DirExists(DataDir) then
  begin
    if UninstallSilent then exit;
    if MsgBox('{#AppName} ist entfernt. Deine Einträge, Bilder und Sicherungen liegen weiter in' + #13#10 + DataDir + #13#10#13#10 +
      'Sollen sie ebenfalls gelöscht werden? Das lässt sich nicht rückgängig machen.' + #13#10#13#10 +
      'Bei "Nein" bleiben sie erhalten und werden bei einer neuen Installation wieder verwendet.',
      mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      if not DelTree(DataDir, True, True, True) or DirExists(DataDir) then
        MsgBox('Nicht alles ließ sich löschen (eine Datei ist noch geöffnet). Bitte den Ordner' + #13#10 + DataDir + #13#10 +
          'nach einem Neustart von Windows selbst löschen.', mbError, MB_OK);
  end;
end;
`;
}
