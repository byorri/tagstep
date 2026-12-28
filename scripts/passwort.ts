// Sets a new password on the host when the old one is forgotten (ADR 0018).
// In a terminal: node scripts/passwort.ts. The Windows starter passes the password on with --stdin.
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { text as readAll } from 'node:stream/consumers';
import { MIN_PASSWORD_LENGTH } from '../server/auth.ts';
import { defaultHome } from '../server/config.ts';
import { inside, redirectedHome } from '../server/instance.ts';
import { checkResetAccess, ResetError, resetPassword } from '../server/passwordReset.ts';
import { APP_NAME } from '../shared/product.ts';

const CANCELLED = 'Abgebrochen. Es wurde nichts geändert.';

/** Asks twice without showing what is typed; null when the user cancels with Ctrl+C or Ctrl+D. */
async function askPassword(): Promise<string | null> {
  // readline echoes what is typed to its output, so that goes nowhere; the prompts are written directly
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const rl = createInterface({ input: process.stdin, output: silent, terminal: true, historySize: 0 });
  const closed = new Promise<null>((resolve) => rl.once('close', () => resolve(null)));
  rl.on('SIGINT', () => rl.close());
  const ask = async (prompt: string) => {
    process.stdout.write(prompt);
    const answer = await Promise.race([new Promise<string>((resolve) => rl.question('', resolve)), closed]);
    process.stdout.write('\n');
    return answer;
  };
  try {
    for (;;) {
      const first = await ask(
        `Neues Passwort (mindestens ${MIN_PASSWORD_LENGTH} Zeichen, bleibt beim Tippen unsichtbar): `,
      );
      if (first === null) return null;
      if (first.length < MIN_PASSWORD_LENGTH) {
        console.log(`Das Passwort braucht mindestens ${MIN_PASSWORD_LENGTH} Zeichen.`);
        continue;
      }
      const second = await ask('Passwort wiederholen: ');
      if (second === null) return null;
      if (first === second) return first;
      console.log('Die beiden Passwörter stimmen nicht überein. Es wurde nichts geändert.');
    }
  } finally {
    rl.close();
  }
}

/** One line of UTF-8 from the starter, or from a pipe. */
async function readPassword(): Promise<string> {
  const line = (await readAll(process.stdin)).replace(/^\uFEFF/, '').replace(/\r?\n$/, '');
  if (/[\r\n\uFFFD]/.test(line))
    throw new ResetError('Das Passwort muss eine einzelne Zeile in UTF-8 sein. Es wurde nichts geändert.');
  return line;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const fromStdin = args.length === 1 && args[0] === '--stdin';
  // an argument shows up in the process list and in the history of the shell
  if (args.length > 0 && !fromStdin)
    throw new ResetError(
      'Bitte ohne Angaben aufrufen. Das Passwort gehört nicht in den Aufruf, es wird danach verdeckt abgefragt.',
    );
  if (!fromStdin && !process.stdin.isTTY)
    throw new ResetError(
      'Hier ist keine Eingabe möglich. Bitte in einem Terminal ausführen, bei Docker mit docker exec -it.',
    );
  const home = defaultHome();
  const redirected = inside(tmpdir(), home) ? null : redirectedHome(home);
  if (redirected)
    throw new ResetError(
      'Dieses Programm wurde aus einer App heraus gestartet, die Windows-Datenordner umleitet. Bitte über den Explorer starten.',
    );
  checkResetAccess(home);
  if (fromStdin) {
    resetPassword(home, await readPassword());
    console.log('Passwort geändert.');
    return;
  }
  console.log(`${APP_NAME}: neues Passwort festlegen`);
  console.log(
    'Einträge, Bilder, Versionen und Sicherungen bleiben unverändert. Alle Geräte melden sich danach neu an.',
  );
  console.log('Abbrechen mit Strg+C.\n');
  const password = await askPassword();
  if (password === null) throw new ResetError(CANCELLED);
  resetPassword(home, password);
  console.log('\nPasswort geändert. Jetzt im Browser neu anmelden.');
}

try {
  await main();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
