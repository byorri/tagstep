import { accessSync, constants, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_NAME } from '../shared/product.ts';
import { buildApp, VERSION } from './app.ts';
import { hasPassword } from './auth.ts';
import { runBackups } from './backup.ts';
import { type Config, defaultHome, loadConfig, refuseProductionPort } from './config.ts';
import { openDb, pruneRevisions } from './db.ts';
import { noteError } from './errorLog.ts';
import { acquireLock, inside, redirectedHome, releaseLock } from './instance.ts';
import { choosePort, takeSecondAddress } from './port.ts';
import { newSetupCode, removeSetupCode, SETUP_CODE_FILE, writeSetupPage } from './setupCode.ts';
import { ROOT } from './version.ts';

// set by the Windows starter (ADR 0007); taken out of the environment so nothing passes it on
const controlToken = process.env.LERNPILOT_CONTROL;
delete process.env.LERNPILOT_CONTROL;
const fromStarter = !!controlToken;
const deployment = process.env.LERNPILOT_DEPLOYMENT;
const restoreHint =
  deployment === 'windows'
    ? `Wiederherstellen über das ${APP_NAME}-Symbol im Infobereich: „Sicherung wiederherstellen …“.`
    : deployment === 'docker'
      ? 'Wiederherstellen: siehe Anleitung zur Docker-Installation, Abschnitt Wiederherstellen.'
      : 'Wiederherstellen mit npm run restore (siehe Anleitung).';

/** start-lernpilot.cmd shows this file when the server does not start; the autostart window is minimised */
const START_ERROR = join(ROOT, 'start-fehler.txt');

let home = '';
function fail(message: string): never {
  if (home) releaseLock(home);
  const text = `${APP_NAME} ${VERSION} startet nicht (${new Date().toLocaleString('de-DE')}).\r\n\r\n${message}\r\n`;
  console.error(text);
  // in a container the log is the place (docker logs), and the program folder is read-only there
  if (deployment === 'docker') process.exit(1);
  try {
    writeFileSync(START_ERROR, text);
  } catch (e) {
    console.error('Die Fehlermeldung ließ sich nicht speichern:', (e as Error).message);
  }
  process.exit(1);
}

let cfg: Config;
try {
  // every check runs before the database is opened, so a development copy never touches real data
  const dataHome = defaultHome();
  // throwaway folders of tests and probes below %TEMP% may stay where the app puts them
  const redirected = inside(tmpdir(), dataHome) ? null : redirectedHome(dataHome);
  if (redirected)
    fail(
      `Dieses Programm wurde aus einer App heraus gestartet, die Windows-Datenordner umleitet (zum Beispiel die Claude- oder Codex-App). Die Daten würden in ${redirected} statt in ${dataHome} landen, und der Server würde mit der App enden.\r\nBitte über die Verknüpfung LernPilot-Server im Autostart-Ordner oder über start-lernpilot.cmd im Explorer starten.`,
    );
  cfg = loadConfig(dataHome);
  refuseProductionPort(cfg.port);
  try {
    accessSync(cfg.home, constants.W_OK);
  } catch {
    fail(
      `In den Datenordner ${cfg.home} darf dieses Programm nicht schreiben (Benutzer ${process.getuid?.() ?? 'unbekannt'}).${deployment === 'docker' ? ' Bitte den Besitzer des Volumes oder die Einstellung user: in docker-compose.yml prüfen.' : ''}`,
    );
  }
} catch (e) {
  fail((e as Error).message);
}
// taken before the database is opened: of two servers starting at once on the same data only one goes on
const other = await acquireLock(cfg.home).catch((e: Error) =>
  fail(`Die Sperre auf ${cfg.home} ließ sich nicht nehmen: ${e.message}`),
);
if (other)
  fail(
    `${APP_NAME} läuft schon mit diesem Datenordner (Prozess ${other > 0 ? other : 'unbekannt'}): ${cfg.home}\r\nEinfach ${APP_NAME} im Browser öffnen. Ein zweiter Server auf denselben Daten wird nicht gestartet.`,
  );
home = cfg.home; // from here on, fail() gives the lock back
let db: ReturnType<typeof openDb>;
try {
  db = openDb(join(cfg.home, 'lernpilot.db'), { appVersion: VERSION });
} catch (e) {
  fail(
    `Die Datenbank ${join(cfg.home, 'lernpilot.db')} lässt sich nicht öffnen: ${(e as Error).message}\r\nNichts löschen. Eine Sicherung liegt in ${join(cfg.home, 'backups')}. ${restoreHint}`,
  );
}
// installed app: the stored port, or another free one if a foreign program took it (we hold the data lock)
if (process.env.LERNPILOT_PORT === 'auto')
  cfg.port = await choosePort(cfg.home, cfg.port).catch((e: Error) => {
    db.close();
    return fail(e.message);
  });
removeSetupCode(cfg.home); // of a start that ended without cleaning up
const setupCode = hasPassword(db) ? undefined : newSetupCode(cfg.home);
let stop: (closeMs?: number, copyMs?: number) => Promise<void> = async () => {};
const app = await buildApp(db, cfg, {
  logger: false,
  setupCode,
  control: controlToken ? { token: controlToken, stop: () => void stop() } : undefined,
  // the starter opens its window for a new password when it reads this line (ADR 0018)
  showResetWindow: fromStarter ? () => console.log('LERNPILOT_PASSWORT') : undefined,
  // ... opens a link with the browser chosen in Windows (ADR 0020)
  openLink: fromStarter ? (url) => console.log(`LERNPILOT_LINK ${url}`) : undefined,
  // the starter reads the server's output and runs a verified setup (ADR 0011)
  updates: fromStarter ? { signalStarter: (line) => console.log(line) } : undefined,
});

// only notes it: Node still ends the process as before
process.on('uncaughtExceptionMonitor', (e) => noteError(cfg.home, 'Server', e));

const backup = async () => {
  try {
    const r = await runBackups(db, cfg.home, cfg.backupTargets);
    if (r)
      for (const t of r)
        console.log(`[Sicherung] ${t.ok ? 'ok' : 'FEHLER'} ${t.target}${t.error ? ': ' + t.error : ''}`);
  } catch (e) {
    noteError(cfg.home, 'Sicherung', e);
  }
};

// in auto mode another program (or a second installation started at the same moment) may take the port between
// the check and here: then the next free one, which choosePort stores
let second: Server | null = null;
const listen = async (tries: number): Promise<void> => {
  try {
    // before the first address, because only this one can be let go again
    if (cfg.host === '127.0.0.1' || cfg.host === '0.0.0.0') second = await takeSecondAddress(app.server, cfg.port);
    await app.listen({ port: cfg.port, host: cfg.host });
  } catch (e) {
    second?.close();
    second = null;
    if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || process.env.LERNPILOT_PORT !== 'auto' || !tries) throw e;
    cfg.port = await choosePort(cfg.home, 0, cfg.port);
    return listen(tries - 1);
  }
};
try {
  await app.ready();
  await listen(5);
} catch (e) {
  db.close();
  fail(
    (e as NodeJS.ErrnoException).code === 'EADDRINUSE'
      ? // not this installation, which would hold the data lock: nobody should sign in there
        `Port ${cfg.port} ist schon belegt, von einem anderen Programm oder einer zweiten Installation. Bitte dort nicht anmelden, sondern das andere Programm beenden und ${APP_NAME} neu starten.`
      : `Der Server lässt sich nicht starten: ${(e as Error).message}`,
  );
}
rmSync(START_ERROR, { force: true });
console.log(`${APP_NAME} ${VERSION} läuft: http://localhost:${cfg.port}  (Daten: ${cfg.home})`);
// the starter logs this output, and opens the window with the page instead
if (setupCode && fromStarter) writeSetupPage(cfg.home, cfg.port, setupCode);
else if (setupCode)
  console.log(
    `Noch kein Passwort festgelegt. Einrichtungscode für die erste Anmeldung: ${setupCode}\n(gilt bis zum nächsten Neustart, steht auch in ${join(cfg.home, SETUP_CODE_FILE)})`,
  );
// the starter waits for this line (LernPilot.exe reads the server's output)
if (fromStarter) console.log(`LERNPILOT_READY ${JSON.stringify({ port: cfg.port, version: VERSION })}`);

setTimeout(() => void backup(), 20_000);
const timer = setInterval(() => {
  void backup();
  pruneRevisions(db);
}, cfg.backupIntervalMinutes * 60_000);

let stopping = false;
stop = async (closeMs = 5_000, copyMs = 20_000) => {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  // open requests: a "Jetzt sichern" may wait for a slow share
  const secondClosed = new Promise<void>((resolve) => (second ? second.close(() => resolve()) : resolve()));
  await Promise.race([Promise.all([app.close(), secondClosed]), wait(closeMs)]);
  // backup() writes the local snapshot synchronously first; only the copy to extra targets is cut short
  await Promise.race([backup(), wait(copyMs)]);
  db.close();
  releaseLock(cfg.home);
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
// the console window was closed (installation from source): Windows ends the process after about 10 s
process.on('SIGHUP', () => void stop(2_000, 5_000));
