// The code for the first password, from the data folder of a test server (server/setupCode.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const setupCode = (home) =>
  /[A-Z2-9]{4}(-[A-Z2-9]{4}){2}/.exec(readFileSync(join(home, 'einrichtungscode.txt'), 'utf8'))[0];
