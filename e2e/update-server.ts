// Server for the update check in a real browser (e2e/updates.mjs): installed 0.7.0-beta.2, a simulated GitHub with
// 0.7.0-beta.3 signed by a throwaway key, throwaway data. Never talks to GitHub. Windows asks without a sign-in, as
// shipped; Docker plays a build for a private repository with the simulated device sign-in.
//   node e2e/update-server.ts <port> <windows|docker> [data folder] [installed version]
// A second start on the same data folder with another version plays the restart after an update.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../server/app.ts';
import { hasPassword, setPassword } from '../server/auth.ts';
import { type Deployment, loadConfig } from '../server/config.ts';
import { openDb } from '../server/db.ts';
import type { Fetch } from '../server/updateFeed.ts';
import * as fg from '../tests/fakeGithub.ts';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2]);

const B3 = fg.manifest({
  notes:
    'Neu:\n- **Updates in der App**: suchen, laden, installieren\n- Sicherung vor jedem Update wird geprüft\n\nVerbessert:\n- Docker: Hinweis mit `docker load` und den passenden Befehlen,\n  ohne Zugriff auf Docker',
});
const B2 = fg.manifest({
  sequence: 2,
  version: '0.7.0-beta.2',
  windows: { ...fg.manifest().windows, file: 'LernPilot-Setup-0.7.0-beta.2.exe' },
});
const gh = fg.github([fg.release('v0.7.0-beta.3', B3), fg.release('v0.7.0-beta.2', B2)]);
let polls = 0;
const fetchImpl: Fetch = async (input, init) => {
  const url = String(input);
  if (url.includes('/login/device/code'))
    return new Response(
      JSON.stringify({
        device_code: 'd',
        user_code: 'WDJB-MJHT',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5,
      }),
    );
  if (url.includes('/login/oauth/access_token'))
    return new Response(
      JSON.stringify(
        ++polls < 3
          ? { error: 'authorization_pending' }
          : {
              access_token: 'ghu_test',
              expires_in: 28800,
              refresh_token: 'ghr_test',
              refresh_token_expires_in: 15897600,
            },
      ),
    );
  if (url.endsWith('/user')) return new Response(JSON.stringify({ login: 'kollege-anna' }));
  // slow the setup a little, so the progress shows
  if (url.includes('/blob/')) await new Promise((r) => setTimeout(r, 1500));
  return gh.fetch(input, init);
};

const home = process.argv[4] || mkdtempSync(join(tmpdir(), 'lp-update-e2e-'));
const deployment: Deployment = process.argv[3] === 'docker' ? 'docker' : 'windows';
const cfg = { ...loadConfig(home, { backupTargets: [], port }), port, deployment };
const db = openDb(join(home, 'lernpilot.db'));
if (!hasPassword(db)) setPassword(db, 'update-e2e-only');
const app = await buildApp(db, cfg, {
  webRoot: join(repo, 'dist'),
  autostart: deployment === 'windows' ? async () => 'ein' : undefined, // no starter here to ask
  updates: {
    installed: process.argv[5] || '0.7.0-beta.2',
    product: {
      appId: 'APP',
      release: {
        releaseRepository: fg.REPO,
        keys: [fg.KEY.key],
        githubAppClientId: deployment === 'docker' ? 'Iv-test' : undefined,
      },
    },
    fetch: fetchImpl,
    signalStarter: (l) => console.log('STARTER:', l),
    vault: fg.VAULT,
  },
});
await app.listen({ port, host: '127.0.0.1' });
console.log(`UPDATE_SERVER_READY http://localhost:${port} ${home}`);
