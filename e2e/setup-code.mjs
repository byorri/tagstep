// The codes a test server writes into its data folder (server/setupCode.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const codeIn = (home, file) => /[A-Z2-9]{4}(-[A-Z2-9]{4}){2}/.exec(readFileSync(join(home, file), 'utf8'))[0];

/** for the first password */
export const setupCode = (home) => codeIn(home, 'einrichtungscode.txt');
/** while too many wrong passwords block signing in */
export const signInCode = (home) => codeIn(home, 'anmeldecode.txt');
