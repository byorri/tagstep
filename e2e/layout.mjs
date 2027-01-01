// Layout check across window sizes and both colour schemes.
// Takes screenshots and measures what the eye would notice: horizontal scrolling, a toolbar that does not fit,
// a sidebar that needs its own scrollbar, how far down the note starts.
//
//   node e2e/layout.mjs <baseUrl> <outDir> [--code=<setup code>] [--assert] [--sizes=<part of a name>,…]
//
// --sizes: only these window sizes, to run parts at the same time (each on a server and data folder of its own).
// The server must already run and use a throwaway data folder (setup is done here, with the code the server prints).
// With --assert it fails when a page or dialog scrolls sideways, the editor toolbar is cut off, or the day header
// moves while the save state changes (saved, unsent, saving, offline, saved again).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { DOC_FORMAT } from '../shared/document.ts';

const [base = 'http://localhost:8441', out = 'test-results/layout'] = process.argv
  .slice(2)
  .filter((a) => !a.startsWith('--'));
const ASSERT = process.argv.includes('--assert');
const ONLY = (process.argv.find((a) => a.startsWith('--sizes='))?.slice(8) ?? '').split(',');
const CODE = process.argv.find((a) => a.startsWith('--code='))?.slice(7);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AXE = readFileSync(join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
/** accessibility is checked once per page and theme, at a common laptop size */
const AXE_SIZE = '1440x900';
const PASSWORD = 'layout-check-only'; // test value for a throwaway data folder

// CSS sizes; a 1920x1080 monitor at 150 % Windows scaling is 1280x720 CSS pixels
const SIZES = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1280x720-150pct', width: 1280, height: 720, scale: 1.5 },
  { name: 'half-960x1040', width: 960, height: 1040 },
  { name: 'tablet-768x1024', width: 768, height: 1024 },
  { name: 'phone-390x844', width: 390, height: 844, scale: 2, mobile: true },
  // browser zoom shrinks the CSS viewport: that 1280x720 window at 200 %, and 1280x1024 at 400 % (WCAG reflow, 320 px)
  { name: 'zoom200-640x360', width: 640, height: 360, scale: 3 },
  { name: 'zoom400-320x256', width: 320, height: 256, scale: 4 },
];
const PAGES = [
  { name: 'tag', hash: '#/tag/2026-12-14' },
  { name: 'tag-leer', hash: '#/tag/2026-12-18' },
  { name: 'woche', hash: '#/uebersicht/2026-12-14' },
  { name: 'suche', hash: '#/suche?q=flex' },
  { name: 'fragen', hash: '#/fragen/merksatz' },
  { name: 'einstellungen', hash: '#/einstellungen' },
  { name: 'wiederholen', hash: '#/wiederholen' },
  { name: 'druck', hash: '#/druck/2026-12-14/2026-12-18' },
  // 0.6: code beside its live preview, and the playground over the day
  { name: 'vorschau', hash: '#/tag/2026-11-10' },
  { name: 'spielwiese', hash: '#/tag/2026-11-10', playground: true },
  // a backup target that failed for two days; `before` runs ahead of the page, `open` once it stands
  {
    name: 'sicherungshinweis',
    hash: '#/tag/2026-12-15',
    before: (page) =>
      page.route('**/api/status', (route) => {
        const at = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
        const path = 'E:\\Sicherungen\\Tagstep-Sicherung';
        const backups = [
          { target: 'lokal', ok: true, at: at(1), lastOk: at(1) },
          { target: path, ok: false, at: at(1), lastOk: at(50), error: 'ENOENT: no such file or directory' },
        ];
        return route.fulfill({ json: { backups, backupTargets: [{ path }] } });
      }),
    open: async (page) => {
      await page.locator('.lp-backuphint__btn').click();
      await page.locator('.lp-backuphint__panel').waitFor();
    },
    after: (page) => page.unroute('**/api/status'),
  },
  // the section of the Windows app, with the longest text it has
  {
    name: 'einstellungen-windows',
    hash: '#/einstellungen',
    before: async (page) => {
      await page.route('**/api/status', async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), deployment: 'windows' } });
      });
      await page.route('**/api/autostart', (route) => route.fulfill({ json: { state: 'gesperrt', canChange: true } }));
    },
    open: (page) => page.getByRole('region', { name: 'Windows-App' }).locator('.lp-banner').scrollIntoViewIfNeeded(),
    after: (page) => page.unroute('**/api/status').then(() => page.unroute('**/api/autostart')),
  },
  // a day that cannot be drawn, with a change the server does not have
  {
    name: 'fehlerseite',
    hash: '#/tag/2026-11-12',
    before: (page) => page.route('**/api/days/2026-11-12', (route) => route.abort()),
    open: async (page) => {
      await page.locator('.lp-editor .bn-editor').click();
      await page.keyboard.type('Nur auf diesem Gerät. '.repeat(12));
      await page.evaluate(() => {
        const banner = document.querySelector('.lp-day .lp-banner:has([aria-label="Hinweis schließen"])');
        const font = document.createElement('font');
        banner.replaceWith(font);
        font.append(banner);
      });
      await page.getByRole('button', { name: 'Hinweis schließen' }).click();
      await page.locator('.lp-fail__where[data-where="device"]').waitFor();
    },
    after: (page) => page.unroute('**/api/days/2026-11-12'),
  },
  // the sign-in page after "Passwort vergessen?": the longest help (Docker) and the hint of the Windows app
  {
    name: 'passwort-docker',
    hash: '#/',
    open: (page) => forgotPassword(page, { deployment: 'docker', resetWindow: false }),
    after: (page) => page.unroute('**/api/session').then(() => page.reload()),
  },
  {
    name: 'passwort-fenster',
    hash: '#/',
    open: (page) => forgotPassword(page, { deployment: 'windows', resetWindow: true }),
    after: (page) => page.unroute('**/api/session').then(() => page.reload()),
  },
];
/** the page as a signed-out device sees it; the session itself stays */
async function forgotPassword(page, how) {
  const session = { authenticated: false, setupNeeded: false, version: '0.0.0', ...how };
  await page.route('**/api/session', (route) => route.fulfill({ json: session }));
  await page.route('**/api/password/window', (route) => route.fulfill({ status: 202, json: { ok: true } }), {
    times: 1,
  });
  await page.reload();
  await page.getByRole('button', { name: 'Passwort vergessen?' }).click();
  await page.locator('.lp-login__steps, .lp-login [role="status"]').first().waitFor();
}
const THEMES = ['dunkel', 'hell'];
/** opened over the day page; `open` runs in the page */
const DIALOGS = [
  { name: 'hilfe', open: (page) => page.keyboard.press('?') },
  { name: 'befehle', open: (page) => page.keyboard.press('Control+k') },
  { name: 'versionen', open: (page) => page.locator('.lp-dayhead').getByRole('button', { name: 'Versionen' }).click() },
  {
    name: 'markieren',
    open: async (page) => {
      const img = page.locator('[data-content-type="image"] img').first();
      await img.scrollIntoViewIfNeeded();
      await img.hover();
      // no mouse click: in a very low window it scrolls first, the pointer is off the image then and the button gone
      await page.getByRole('button', { name: 'Markieren' }).dispatchEvent('click');
    },
  },
  {
    name: 'wiederherstellen',
    hash: '#/einstellungen',
    open: async (page) => {
      await page.getByRole('button', { name: 'Wiederherstellen …' }).click();
      await page.locator('dialog[open] .lp-snap').first().waitFor();
    },
  },
  {
    name: 'wiederherstellen-pruefung',
    hash: '#/einstellungen',
    open: async (page) => {
      await page.getByRole('button', { name: 'Wiederherstellen …' }).click();
      await page.locator('dialog[open] .lp-snap').first().waitFor();
      await page.locator('dialog[open]').getByRole('button', { name: 'Prüfen', exact: true }).click();
      await page.locator('dialog[open] .lp-checks').waitFor();
    },
  },
  {
    name: 'fehlerbericht',
    hash: '#/einstellungen',
    open: async (page) => {
      await page.getByRole('button', { name: 'Fehlerbericht', exact: true }).click();
      await page.locator('dialog[open] section[aria-busy="false"]').waitFor();
    },
  },
];

mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', chromiumSandbox: true });
const rows = [];
const stability = [];
let setupDone = false;
let seeded = false;

const text = (t) => [{ type: 'text', text: t, styles: {} }];
const code = (id, language, t) => ({ id, type: 'codeBlock', props: { language }, content: text(t), children: [] });
/** a day with HTML, CSS beside the preview in columns, and JavaScript; once per data folder */
async function seedPreviewDay(ctx, headers) {
  const doc = [
    { id: 'l-h', type: 'heading', props: { level: 2 }, content: text('Karte mit Flexbox'), children: [] },
    code('l-html', 'html', '<div class="karte">\n  <h3>Titel</h3>\n  <p>Ein Absatz mit etwas Text.</p>\n</div>'),
    {
      id: 'l-cols',
      type: 'columnList',
      props: {},
      children: [
        {
          id: 'l-c1',
          type: 'column',
          props: { width: 1 },
          children: [
            code(
              'l-css',
              'css',
              '.karte {\n  display: flex;\n  gap: 1rem;\n  padding: 1rem;\n  border: 2px solid teal;\n}',
            ),
          ],
        },
        {
          id: 'l-c2',
          type: 'column',
          props: { width: 1 },
          children: [{ id: 'l-prev', type: 'codePreview', props: { height: 320 }, children: [] }],
        },
      ],
    },
    code('l-js', 'javascript', "document.querySelector('h3').textContent += '!';\nconsole.log('fertig');"),
  ];
  const r = await ctx.request.put(base + '/api/days/2026-11-10', {
    data: { format: DOC_FORMAT, baseRevision: 0, doc },
    headers,
  });
  return r.ok() || r.status() === 409;
}

/**
 * Walks the save state through every label it shows in normal use and compares where the date, the save state, the
 * buttons and the editor stand. Any difference is a layout shift the user would see while typing.
 */
async function headerStability(ctx, page) {
  let slow = false;
  await page.route('**/api/days/**', async (route) => {
    if (slow && route.request().method() === 'PUT') await new Promise((r) => setTimeout(r, 2500));
    await route.continue();
  });
  await page.goto(base + '/#/tag/2026-12-14');
  await page.locator('.lp-status[data-status="gespeichert"]').waitFor();
  const measure = () =>
    page.evaluate(() => {
      // relative to the document: typing may scroll the window, which is no layout shift
      const box = (e) => {
        const b = e.getBoundingClientRect();
        if (!b.width && !b.height) return 'verborgen';
        return [b.x + scrollX, b.y + scrollY, b.width, b.height].map(Math.round).join(',');
      };
      const q = (s) => document.querySelector(s);
      return {
        status: q('.lp-status').dataset.status,
        key: [q('.lp-dayhead h1'), q('.lp-dayhead__date'), q('.lp-status'), ...q('.lp-dayhead__tools').children]
          .map(box)
          // where the editor starts, not its height: that grows while the day's images still load
          .concat(box(q('.lp-editorcard')).split(',').slice(0, 3).join(','))
          .join(' | '),
      };
    });
  const seen = [await measure()];
  slow = true;
  await page.locator('.lp-editor .bn-editor p').first().click();
  await page.keyboard.type('x');
  seen.push(await measure()); // ungespeichert
  await page.locator('.lp-status[data-status="speichert"]').waitFor();
  seen.push(await measure());
  await ctx.setOffline(true);
  await page.keyboard.type('y');
  await page.locator('.lp-status[data-status="offline"]').waitFor();
  seen.push(await measure());
  await ctx.setOffline(false);
  slow = false;
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.locator('.lp-status[data-status="gespeichert"]').waitFor({ timeout: 15000 });
  seen.push(await measure());
  await page.unroute('**/api/days/**');
  const moved = seen.filter((m) => m.key !== seen[0].key);
  return {
    states: seen.map((m) => m.status).join(' > '),
    moved: moved.map((m) => `${m.status}: ${m.key}`),
    first: seen[0].key,
  };
}

for (const size of SIZES.filter((s) => ONLY.some((part) => s.name.includes(part)))) {
  for (const theme of THEMES) {
    const ctx = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.scale ?? 1,
      isMobile: !!size.mobile,
      hasTouch: !!size.mobile,
    });
    await ctx.addInitScript((t) => localStorage.setItem('lp-theme', t), theme);
    const origin = { Origin: base };
    if (!setupDone) {
      const r = await ctx.request.post(base + '/api/setup', {
        data: { password: PASSWORD, code: CODE },
        headers: origin,
      });
      setupDone = r.ok() || r.status() === 409;
    }
    await ctx.request.post(base + '/api/login', { data: { password: PASSWORD }, headers: origin });
    if (!seeded) seeded = await seedPreviewDay(ctx, origin);
    const page = await ctx.newPage();
    for (const p of PAGES) {
      await p.before?.(page);
      await page.goto(base + '/' + p.hash);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(p.name.startsWith('tag') || p.name === 'vorschau' ? 900 : 300);
      if (p.playground) {
        await page.locator('.lp-preview').getByRole('button', { name: 'Ausprobieren' }).click();
        await page.locator('.lp-playground .cm-content').first().waitFor();
        await page.waitForTimeout(600);
      }
      if (p.open) {
        await p.open(page);
        await page.waitForTimeout(300);
      }
      const m = await page.evaluate(() => {
        const q = (s) => document.querySelector(s);
        const over = (el) => (el ? el.scrollWidth - el.clientWidth : null);
        const toolbar = q('.lp-toolbar');
        const side = q('.lp-side');
        const editor = q('.lp-editor .bn-editor');
        const cards = [...document.querySelectorAll('.lp-weekcard')];
        const tools = [...document.querySelectorAll('.lp-tool')];
        const box = toolbar?.getBoundingClientRect();
        return {
          // a tool that sticks out of the toolbar or is clipped by it (the bug before the refactor)
          toolsCut: box ? tools.filter((t) => t.getBoundingClientRect().right > box.right + 1).length : null,
          toolbarRows: tools.length ? new Set(tools.map((t) => Math.round(t.getBoundingClientRect().top))).size : null,
          toolLabels: tools.filter((t) => t.querySelector('.lp-tool__label')?.offsetParent).length,
          headerHeight: q('.lp-dayhead') ? Math.round(q('.lp-dayhead').getBoundingClientRect().height) : null,
          pageOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          toolbarOverflowX: over(toolbar),
          sidebarScrolls: side ? side.scrollHeight > side.clientHeight + 1 : null,
          editorTop: editor ? Math.round(editor.getBoundingClientRect().top) : null,
          weekRows: cards.length ? new Set(cards.map((c) => Math.round(c.getBoundingClientRect().top))).size : null,
          // the playground's own bars must fit; the code and the console scroll inside themselves
          playgroundOverflowX: q('.lp-playground[open]')
            ? Math.max(...[...document.querySelectorAll('.lp-playground__bar, .lp-playground__head')].map(over))
            : null,
        };
      });
      if (size.name === AXE_SIZE) {
        await page.evaluate(AXE); // evaluate is not subject to the page's CSP
        m.axe = await page.evaluate(async () =>
          (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations
            .filter((v) => v.impact === 'serious' || v.impact === 'critical')
            .map((v) => `${v.id}(${v.nodes.length}) ${v.nodes[0]?.target?.join(' ')}`),
        );
      }
      const file = `${size.name}_${theme}_${p.name}.png`;
      await page.screenshot({ path: join(out, file) });
      rows.push({ size: size.name, theme, page: p.name, ...m, file });
      await p.after?.(page);
    }
    for (const d of DIALOGS) {
      await page.goto(base + '/' + (d.hash ?? '#/tag/2026-12-14'));
      if (d.hash) await page.locator('h1').waitFor();
      else await page.locator('.lp-editor .bn-editor').waitFor();
      await page.locator('body').click({ position: { x: 1, y: 1 } }); // focus off the editor so '?' is a shortcut
      await d.open(page);
      const dialog = page.locator('dialog[open]');
      await dialog.waitFor();
      await page.waitForTimeout(300);
      const m = await dialog.evaluate((el) => {
        const b = el.getBoundingClientRect();
        // content that sticks out of the dialog box; inside a row that scrolls sideways on purpose it is reachable
        const scrolls = (e) => {
          for (let p = e.parentElement; p && p !== el; p = p.parentElement)
            if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return true;
          return false;
        };
        const out = [...el.querySelectorAll('*')]
          .filter((e) => !scrolls(e))
          .map((e) => e.getBoundingClientRect().right - b.right);
        return {
          pageOverflowX: Math.max(0, Math.round(b.right - document.documentElement.clientWidth), Math.round(-b.left)),
          dialogOverflowX: Math.max(0, el.scrollWidth - el.clientWidth, ...out.map(Math.round)),
        };
      });
      const file = `${size.name}_${theme}_dialog-${d.name}.png`;
      await page.screenshot({ path: join(out, file) });
      rows.push({ size: size.name, theme, page: `dialog-${d.name}`, ...m, file });
      await page.keyboard.press('Escape');
    }
    if (theme === 'dunkel') stability.push({ size: size.name, ...(await headerStability(ctx, page)) });
    await ctx.close();
  }
}
await browser.close();
writeFileSync(join(out, 'metrics.json'), JSON.stringify({ rows, stability }, null, 1));

for (const s of stability) {
  console.log(`${s.size.padEnd(16)} Kopf bei ${s.states}: ${s.moved.length ? 'VERSCHOBEN' : 'stabil'}`);
  for (const m of s.moved) console.log(`    vorher ${s.first}\n    ${m}`);
}
const shifted = stability.filter((s) => s.moved.length);

const axeProblems = rows.filter((r) => r.axe?.length);
for (const r of axeProblems) console.log(`axe ${r.theme} ${r.page}: ${r.axe.join('; ')}`);
console.log(
  axeProblems.length
    ? `${axeProblems.length} Ansichten mit axe-Verstößen`
    : `axe (${AXE_SIZE}, hell und dunkel): keine schweren Verstöße`,
);
const problems = rows.filter(
  (r) =>
    r.pageOverflowX > 0 ||
    (r.toolbarOverflowX ?? 0) > 0 ||
    (r.toolsCut ?? 0) > 0 ||
    (r.playgroundOverflowX ?? 0) > 0 ||
    (r.dialogOverflowX ?? 0) > 0,
);
for (const r of problems) console.log(`Überlauf ${r.size} ${r.theme} ${r.page}: ${JSON.stringify(r)}`);
for (const r of rows.filter((x) => x.theme === 'dunkel' && !x.page.startsWith('dialog-'))) {
  console.log(
    [
      r.size.padEnd(16),
      r.page.padEnd(13),
      `seitlich ${r.pageOverflowX}`,
      `Werkzeugleiste ${r.toolbarOverflowX ?? '-'}/${r.toolsCut ?? '-'} abgeschnitten, ${r.toolbarRows ?? '-'} Zeilen, ${r.toolLabels ?? '-'} Beschriftungen`,
      `Kopf ${r.headerHeight ?? '-'}px`,
      `Leiste scrollt ${r.sidebarScrolls ?? '-'}`,
      `Editor ab ${r.editorTop ?? '-'}px`,
      `Wochenzeilen ${r.weekRows ?? '-'}`,
    ].join('  '),
  );
}
console.log(
  problems.length
    ? `${problems.length} Ansichten mit Überlauf oder abgeschnittenen Werkzeugen`
    : 'kein Überlauf, nichts abgeschnitten',
);
console.log(
  shifted.length
    ? `${shifted.length} Größen mit verschobenem Kopfbereich`
    : 'Kopfbereich bei jedem Speicherzustand stabil',
);
if (ASSERT && (problems.length || axeProblems.length || shifted.length)) process.exit(1);
