// Takes the README pictures (docs/bilder) from the running app, light and dark: node e2e/bilder.mjs [outDir]. Every
// note, picture and line of code below is made up for them. Needs a build (npm run build) and Microsoft Edge; own data folder and port.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { DOC_FORMAT } from '../shared/document.ts';
import { setupCode } from './setup-code.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs', 'bilder'));
const PORT = 8437;
const BASE = `http://localhost:${PORT}`;
const HOME = mkdtempSync(join(tmpdir(), 'lernpilot-bilder-'));

let n = 0;
const text = (s, styles = {}) => ({ type: 'text', text: s, styles });
/** 'a `b` c' → text with b as code */
const rich = (s) => s.split('`').flatMap((part, i) => (part ? [text(part, i % 2 ? { code: true } : {})] : []));
const block = (type, content, props = {}, children = []) => ({ id: `bild-${++n}`, type, props, content, children });
const h = (s) => block('heading', [text(s)], { level: 2 });
const p = (s) => block('paragraph', rich(s));
const li = (s) => block('bulletListItem', rich(s));
const note = (kind, s, props = {}) => block('callout', rich(s), { kind, source: '', ...props });
const code = (language, s) => block('codeBlock', [text(s)], { language });
const preview = (height) => block('codePreview', undefined, { height });

const PLANTS = `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;font:17px/1.5 "Segoe UI",sans-serif;background:#f3f4f4;color:#1c2826}
  header{background:#1f7a55;color:#fff;font-weight:600;padding:16px 26px}
  main{display:flex;gap:20px;padding:26px}
  article{flex:1;background:#fff;border-radius:14px;padding:20px;box-shadow:0 1px 3px #0002}
  article:last-child{padding:0}
  h2{margin:0 0 6px;font-size:23px} p{margin:0 0 14px}
  span{display:inline-block;background:#1f7a55;color:#fff;border-radius:6px;padding:6px 16px}
</style><header>Pflanzenliste</header><main>
<article><h2>Monstera</h2><p>Mag helles Licht, aber keine direkte Sonne.</p><span>Gießen</span></article>
<article><h2>Efeutute</h2><p>Kommt auch mit wenig Licht zurecht.</p><span>Gießen</span></article>
<article><h2>Aloe vera</h2><p>Braucht nur wenig Wasser und viel Licht.</p><span>Gießen</span></article></main>`;

const days = (picture) => ({
  '2026-12-07': [
    h('Seitenaufbau #html'),
    p('`header`, `main` und `footer` geben der Seite ihre Abschnitte.'),
    h('Bilder #html'),
    note('merksatz', 'Ein Bild mit Aussage braucht einen Alternativtext.'),
  ],
  '2026-12-08': [
    h('Abstände #css'),
    p('`padding` liegt innerhalb des Rahmens, `margin` außerhalb.'),
    h('Farben und Kontrast #css'),
    note('tipp', 'Die Entwicklertools zeigen den Kontrast direkt an der Farbe.'),
  ],
  '2026-12-09': [
    h('Pflanzenkarte bauen #css #javascript'),
    p('Ziel: eine kleine Karte mit Name, Hinweis und Knopf. Das Ergebnis steht direkt neben dem Code.'),
    block('columnList', undefined, {}, [
      block('column', undefined, { width: 1 }, [
        code(
          'html',
          `<article class="karte">
  <h2>Monstera</h2>
  <p>Mag helles Licht.</p>
  <button id="giessen">
    Gießen
  </button>
</article>`,
        ),
        code(
          'css',
          `.karte {
  max-width: 18rem;
  padding: 1.5rem;
  border-radius: 1rem;
  background: #e8f5ee;
  font-family: sans-serif;
}

button {
  padding: 0.6rem 1.2rem;
  border: 0;
  border-radius: 0.5rem;
  background: #1f7a55;
  color: white;
}`,
        ),
        code(
          'javascript',
          `const knopf = document
  .querySelector('#giessen');
let anzahl = 0;

knopf.addEventListener('click', () => {
  anzahl++;
  knopf.textContent =
    'Gegossen: ' + anzahl;
});`,
        ),
      ]),
      block('column', undefined, { width: 1 }, [
        preview(260),
        note('merksatz', '`querySelector` findet das erste passende Element.'),
        note('tipp', 'Erst das HTML fertig machen, dann gestalten, dann das Verhalten ergänzen.'),
      ]),
    ]),
  ],
  '2026-12-10': [
    h('Flexbox #css'),
    block('paragraph', [
      text('Mit Flexbox ordne ich Elemente in einer Reihe oder Spalte an. Die Angaben stehen beim '),
      text('Elternelement', { bold: true }),
      text('.'),
    ]),
    li('`gap` für den Abstand zwischen den Elementen'),
    li('`justify-content` verteilt entlang der Hauptachse'),
    li('`align-items` richtet quer dazu aus'),
    note('merksatz', 'Bei `flex-direction: column` tauschen Haupt- und Querachse.'),
    h('Fehler in der Pflanzenliste #css'),
    p('In der Liste sieht eine Karte anders aus als die anderen. Im Screenshot habe ich die Stelle markiert.'),
    picture,
    note('fehler', 'Der dritten Karte fehlte `padding`, weil die Klasse falsch geschrieben war.'),
    note('frage', 'Wann nehme ich Flexbox und wann Grid?', { status: 'offen' }),
  ],
  '2026-12-11': [
    h('Tageszeiten mit einem Regler #javascript'),
    p('Der Regler ändert die Uhrzeit, das Bild passt Himmel und Sonne an.'),
    code(
      'html',
      `<div class="szene">
  <div class="sonne"></div>
  <div class="wiese"></div>
  <div class="haus"></div>
</div>
<label for="uhrzeit">Uhrzeit: <output></output></label>
<input id="uhrzeit" type="range" min="0" max="23" value="12">`,
    ),
    code(
      'css',
      `body { margin: 1.5rem; font-family: sans-serif; }
.szene {
  position: relative;
  height: 20rem;
  overflow: hidden;
  border-radius: 1rem;
  background: linear-gradient(#8fd0f0, #e8f6fc);
}
.szene[data-zeit="abend"] { background: linear-gradient(#e8745a, #fbe3c8); }
.szene[data-zeit="nacht"] { background: linear-gradient(#0f1c3f, #35477d); }
.sonne {
  position: absolute;
  left: calc(var(--stunde) / 24 * 100%);
  top: calc(12% + var(--hoehe) * 45%);
  width: 4rem;
  height: 4rem;
  border-radius: 50%;
  background: #ffd54a;
}
.szene[data-zeit="nacht"] .sonne { background: #f2f0dc; }
.wiese {
  position: absolute;
  inset: 68% -10% -60%;
  border-radius: 50%;
  background: #417f5d;
}
.haus {
  position: absolute;
  right: 22%;
  bottom: 18%;
  width: 8rem;
  height: 5rem;
  background: #f7efe0;
}
.haus::before {
  content: "";
  position: absolute;
  inset: -3rem -1rem 100%;
  background: #b5533c;
  clip-path: polygon(50% 0, 100% 100%, 0 100%);
}
label { display: block; margin: 1.5rem 0 0.5rem; font-size: 1.25rem; font-weight: bold; }
input { width: 100%; accent-color: #1f5c42; }`,
    ),
    code(
      'javascript',
      `const szene = document.querySelector('.szene');
const regler = document.querySelector('#uhrzeit');
const anzeige = document.querySelector('output');

function tageszeit(stunde) {
  if (stunde < 6 || stunde > 20) return 'nacht';
  if (stunde > 17) return 'abend';
  return 'tag';
}

function zeige() {
  const stunde = Number(regler.value);
  const hoehe = Math.abs(stunde - 12) / 9;

  szene.dataset.zeit = tageszeit(stunde);
  szene.style.setProperty('--stunde', stunde);
  szene.style.setProperty('--hoehe', hoehe);
  anzeige.textContent = stunde + ' Uhr';
  console.log(stunde + ' Uhr:', tageszeit(stunde));
}

regler.addEventListener('input', zeige);
zeige();`,
    ),
    preview(480),
    h('Änderungen sichern #git'),
    li('`git add` wählt aus, `git commit` hält den Stand fest.'),
  ],
});

const mark = (type, color, pts, more = {}) => ({ type, color, width: 0.004, pts, ...more });

mkdirSync(OUT, { recursive: true });
const server = spawn(process.execPath, ['server/main.ts'], {
  cwd: ROOT,
  env: { ...process.env, LERNPILOT_HOME: HOME, LERNPILOT_PORT: String(PORT) },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const exited = new Promise((done) => server.once('exit', done));
// the scale of the whole browser, not of one page: the preview runs in a process of its own and has to follow it
const browser = await chromium.launch({
  channel: 'msedge',
  chromiumSandbox: true,
  args: ['--force-device-scale-factor=2'],
});
try {
  for (let i = 0; ; i++) {
    const up = await fetch(`${BASE}/api/health`).catch(() => null);
    if (up?.ok) break;
    if (i === 50) throw new Error('Server startet nicht');
    await new Promise((r) => setTimeout(r, 200));
  }

  const draft = await browser.newPage({ viewport: { width: 960, height: 428 }, deviceScaleFactor: 2 });
  await draft.setContent(PLANTS);
  const png = await draft.screenshot();
  await draft.close();
  const url = `/files/${createHash('sha256').update(png).digest('hex')}.png`;
  const picture = block('image', undefined, {
    url,
    name: 'pflanzenliste.png',
    caption: 'Pflanzenliste: Die dritte Karte sieht anders aus als die anderen',
    showPreview: true,
    previewWidth: 740,
    annotations: JSON.stringify({
      aspect: 428 / 960,
      shapes: [
        mark('ellipse', '#0a8a5a', [
          [0.03, 0.46],
          [0.155, 0.6],
        ]),
        mark('rect', '#d6362a', [
          [0.685, 0.16],
          [0.987, 0.655],
        ]),
        mark('arrow', '#d6362a', [
          [0.6, 0.84],
          [0.68, 0.69],
        ]),
        mark('text', '#d6362a', [[0.24, 0.85]], { width: 0.005, text: 'Hier fehlt der Innenabstand' }),
      ],
    }),
  });

  const page = await browser.newPage({ viewport: null });
  await page.goto(BASE);
  // 1440 × 900 for the page itself, whatever the window frame takes
  const cdp = await page.context().newCDPSession(page);
  const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
  const inner = await page.evaluate(() => [innerWidth, innerHeight]);
  await cdp.send('Browser.setWindowBounds', {
    windowId,
    bounds: { width: bounds.width + 1440 - inner[0], height: bounds.height + 900 - inner[1] },
  });
  // a throwaway data folder: the password only opens it
  await page.evaluate(
    async ([url, bytes, all, format, code]) => {
      const send = async (path, method, body, type = 'application/json') => {
        const r = await fetch(path, { method, headers: { 'Content-Type': type }, body });
        if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
      };
      await send('/api/setup', 'POST', JSON.stringify({ password: 'nur-fuer-die-bilder', code }));
      await send(url, 'PUT', new Uint8Array(bytes), 'image/png');
      for (const [date, doc] of Object.entries(all))
        await send(`/api/days/${date}`, 'PUT', JSON.stringify({ format, baseRevision: 0, doc }));
    },
    [url, [...png], days(picture), DOC_FORMAT, setupCode(HOME)],
  );
  const open = async (date) => {
    await page.goto(`${BASE}/#/tag/${date}`);
    await page.reload();
    await page.locator('.bn-editor h2').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState('networkidle');
  };
  let theme;
  const shoot = async (name) => {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement.blur()); // no caret, no focus ring
    await page.waitForTimeout(400); // highlighting and transitions settle
    await page.screenshot({ path: join(OUT, `${name}-${theme}.png`) });
  };
  const run = (scope) => scope.getByRole('button', { name: 'Ausführen' });

  for (const [name, colorScheme] of [
    ['hell', 'light'],
    ['dunkel', 'dark'],
  ]) {
    theme = name;
    await page.emulateMedia({ colorScheme });
    await open('2026-12-10');
    await shoot('tagesansicht');

    await page.locator('[data-content-type="image"] img').first().hover();
    await page.getByRole('button', { name: 'Markieren', exact: true }).click();
    await page.getByRole('dialog', { name: 'Bild markieren' }).waitFor();
    await shoot('bildmarkierungen');

    await open('2026-12-09');
    await run(page).click();
    const water = page.frameLocator('.lp-preview iframe').locator('#giessen');
    for (let i = 0; i < 3; i++) await water.click();
    // no selected block in the picture
    await page.locator('.bn-editor h2').click();
    await shoot('live-vorschau');

    await open('2026-12-11');
    await page.getByRole('button', { name: 'Ausprobieren' }).last().click();
    const playground = page.getByRole('dialog');
    await playground.getByRole('tab', { name: 'JavaScript' }).click();
    await run(playground).click();
    await playground
      .frameLocator('iframe')
      .locator('#uhrzeit')
      .evaluate((slider) => {
        slider.value = '19';
        slider.dispatchEvent(new Event('input'));
      });
    await shoot('spielwiese');
  }
} finally {
  await browser.close();
  server.kill();
  await exited;
  rmSync(HOME, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`8 Bilder nach ${OUT}`);
