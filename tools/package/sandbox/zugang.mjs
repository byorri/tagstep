// Sandbox helper: stores a made-up GitHub access with the installed app's own code (no network needed) and checks that
// it is protected on disk and readable again. node zugang.mjs <program folder> <data folder> [blob of another PC]
import { deepEqual, equal, throws } from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [prog, home, foreign] = process.argv.slice(2);
const load = (file) => import(pathToFileURL(join(prog, 'app', 'server', file)).href);
const { loginFile, readGrant, writeGrant, LoginGone } = await load('githubLogin.ts');
const { windowsVault } = await load('windowsVault.ts');
const vault = windowsVault(join(prog, 'LernPilot.exe'));

const grant = { accessToken: 'ghu_ErfundenÄ', refreshToken: 'ghr_Erfunden', login: 'sandbox', connectedAt: 'heute' };
writeGrant(home, grant, vault);
const stored = readFileSync(loginFile(home), 'utf8');
equal(stored.includes('Erfunden'), false);
equal(Buffer.from(JSON.parse(stored).protected, 'base64').includes('Erfunden'), false);
deepEqual({ ...readGrant(home, vault) }, grant);
if (foreign) {
  writeFileSync(loginFile(home), JSON.stringify({ login: 'fremd', connectedAt: 'x', protected: foreign }));
  throws(() => readGrant(home, vault), LoginGone);
}
