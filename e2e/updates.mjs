// The update function in a real browser (Microsoft Edge via playwright-core), against e2e/update-server.ts: a
// simulated GitHub, never the real one. Walks through consent, check, download, the dialog and the hand-over to the
// starter; then the view from another device (dark, phone size) and Docker, there also the sign-in with a code.
// Screenshots in test-results/updates. Usage: node e2e/updates.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'test-results', 'updates');
mkdirSync(OUT, { recursive: true });
const AXE = readFileSync(join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
const PASSWORD = 'update-e2e-only'; // test value for a throwaway data folder
const results = [];

function startServer(port, mode, home = '', installed = '') {
  const p = spawn(process.execPath, [join(ROOT, 'e2e', 'update-server.ts'), String(port), mode, home, installed], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = [];
  const server = { p, lines, home };
  server.ready = new Promise((resolve, reject) => {
    p.stdout.on('data', (d) => {
      for (const l of String(d).split('\n')) {
        lines.push(l);
        if (l.startsWith('UPDATE_SERVER_READY')) {
          server.home = l.split(' ')[2].trim();
          resolve();
        }
      }
    });
    p.stderr.on('data', (d) => process.stderr.write(d));
    p.on('exit', (c) => reject(new Error(`Server beendet (${c})`)));
  });
  return server;
}
const stopServer = (server) =>
  new Promise((resolve) => {
    server.p.once('exit', resolve);
    server.p.kill();
  });

async function step(name, fn) {
  try {
    await fn();
    results.push(['PASS', name]);
    console.log(`PASS ${name}`);
  } catch (e) {
    results.push(['FAIL', name, e.message]);
    console.log(`FAIL ${name}: ${e.message.split('\n')[0]}`);
  }
}

const expect = (ok, what) => {
  if (!ok) throw new Error(what);
};

async function signedIn(browser, base, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
  const headers = { origin: base };
  await ctx.request.post(`${base}/api/setup`, { data: { password: PASSWORD }, headers });
  await ctx.request.post(`${base}/api/login`, { data: { password: PASSWORD }, headers });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/#/einstellungen`);
  await page.getByRole('button', { name: 'Version und Updates' }).click();
  return { ctx, page, errors };
}

const section = (page) => page.locator('#einst-ueber');
const shot = (page, name) => section(page).screenshot({ path: join(OUT, `${name}.png`) });
const noSideScroll = (page) =>
  page.evaluate(() => document.scrollingElement.scrollWidth <= document.scrollingElement.clientWidth + 1);
async function axe(page) {
  await page.evaluate(AXE); // evaluate is not subject to the page's CSP
  const v = await page.evaluate(
    async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations,
  );
  return v.map((x) => `${x.id} (${x.nodes.length})`);
}

const browser = await chromium.launch({ channel: 'msedge' });

// ---- Windows, at the server PC ----------------------------------------------------------------------------------
{
  const port = 8446;
  const base = `http://localhost:${port}`;
  const server = startServer(port, 'windows');
  await server.ready;
  const { ctx, page, errors } = await signedIn(browser, base);
  const s = section(page);

  await step('Erster Besuch fragt einmal nach der automatischen Suche', async () => {
    await s.getByText('Automatisch suchen?').waitFor();
    await shot(page, 'w1-zustimmung');
    await s.getByRole('button', { name: 'Ja, automatisch suchen' }).click();
    await s.getByRole('radio', { name: 'An', checked: true }).waitFor();
    expect(!(await s.getByText('Automatisch suchen?').count()), 'Frage steht noch da');
  });

  await step('Jetzt suchen zeigt beta.3 mit Änderungen und setzt den Punkt an Einstellungen', async () => {
    await s.getByRole('button', { name: 'Jetzt suchen' }).click();
    await s.getByText('0.7.0-beta.3 ist verfügbar').waitFor();
    await s.getByText('Updates in der App', { exact: false }).first().waitFor();
    expect(await page.locator('.lp-nav').getByText('Update verfügbar').count(), 'kein Hinweis in der Seitenleiste');
    expect(!(await s.locator('.lp-update__notes').innerHTML()).includes('**'), 'Sternchen im Änderungsprotokoll');
    await shot(page, 'w2-verfuegbar');
  });

  await step('Ohne Anmeldung bei GitHub: keine Verbindung angeboten, der Weg über Dateien bleibt', async () => {
    expect(!(await s.getByText('GitHub-Verbindung').count()), 'GitHub-Verbindung wird angeboten');
    expect(!(await s.getByText('dein GitHub-Konto', { exact: false }).count()), 'Hinweis auf ein GitHub-Konto');
    await s.getByRole('link', { name: 'Download-Seite öffnen' }).waitFor();
  });

  await step('Abfragegrenze und abgelaufene Freigabe: verständliche Meldung, kein Alarm', async () => {
    const answers = {
      grenze: 'Von diesem Internetanschluss kamen zu viele Abfragen an GitHub.',
      abgelaufen: 'Die Freigabe von 0.7.0-beta.3 galt bis 19.3.2027 und ist abgelaufen.',
    };
    for (const [kind, message] of Object.entries(answers)) {
      await page.route('**/api/updates/check', async (route) => {
        const now = await (await ctx.request.get(`${base}/api/updates`)).json();
        await route.fulfill({
          json: { ...now, offer: undefined, error: { kind, message, at: new Date().toISOString() } },
        });
      });
      await s.getByRole('button', { name: 'Jetzt suchen' }).click();
      await s.getByText(message).waitFor();
      expect(!(await s.getByText('nicht vertrauenswürdig', { exact: false }).count()), `${kind}: falscher Alarm`);
      expect(!(await s.getByText('Du hast die neueste Version.').count()), `${kind}: „neueste Version“ steht da`);
      await shot(page, `w3-${kind}`);
      await page.unroute('**/api/updates/check');
    }
    await s.getByRole('button', { name: 'Jetzt suchen' }).click();
    await s.getByText('0.7.0-beta.3 ist verfügbar').waitFor();
  });

  await step('Update laden zeigt den Fortschritt und dann die Installation', async () => {
    await s.getByRole('button', { name: 'Update laden' }).click();
    await s.locator('progress').waitFor();
    await shot(page, 'w4-laden');
    await s.getByRole('button', { name: 'Jetzt installieren …' }).waitFor({ timeout: 30_000 });
    expect(
      !(await s.getByRole('button', { name: 'Beim Beenden installieren' }).count()),
      'Beim Beenden gibt es nicht mehr',
    );
    await shot(page, 'w5-bereit');
    expect(await noSideScroll(page), 'Seite scrollt seitwärts');
  });

  await step('Barrierefreiheit der Seite (axe, hell)', async () => {
    const v = await axe(page);
    expect(!v.length, v.join(', '));
  });

  await step('Ein ungesendeter Eintrag sperrt das Installieren, bis er beim Server ist', async () => {
    const day = '2026-12-14';
    const unsent = 'Noch nicht beim Server';
    const before = errors.length;
    // the server takes no entries for now, as when the connection drops: the entry stays on this device
    await page.route('**/api/days/**', (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue()));
    await page.goto(`${base}/#/tag/${day}`);
    await page.locator('.lp-status[data-status="gespeichert"]').waitFor();
    await page.locator('.lp-editor .bn-editor p').first().click();
    await page.keyboard.type(unsent);
    await page.locator('.lp-status:not([data-status="gespeichert"]):not([data-status="ungespeichert"])').waitFor();
    await page.goto(`${base}/#/einstellungen`);
    await page.getByRole('button', { name: 'Version und Updates' }).click();
    await s.getByRole('button', { name: 'Jetzt installieren …' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByText('ist noch ein Eintrag nicht beim Server', { exact: false }).waitFor();
    expect(
      !(await dlg.getByRole('button', { name: 'Installieren', exact: true }).count()),
      'Installieren trotz Entwurf',
    );
    await dlg.screenshot({ path: join(OUT, 'w6a-entwurf.png') });
    await page.unroute('**/api/days/**');
    await dlg.getByRole('button', { name: 'Erneut prüfen' }).click();
    await dlg.getByText('Alle Einträge dieses Geräts sind beim Server.').waitFor({ timeout: 15_000 });
    const saved = await (await ctx.request.get(`${base}/api/days/${day}`)).text();
    expect(saved.includes(unsent), 'Eintrag kam nicht beim Server an');
    await dlg.getByRole('button', { name: 'Abbrechen' }).click();
    expect(!server.lines.some((l) => l.includes('LERNPILOT_UPDATE')), 'schon an den Starter übergeben');
    // the refused saves above show up as failed requests in the console; they were made on purpose
    for (let i = errors.length - 1; i >= before; i--) if (errors[i].includes('net::ERR_FAILED')) errors.splice(i, 1);
  });

  await step('Dialog: alles beim Server, Hinweis auf fehlende Windows-Codesignatur', async () => {
    await s.getByRole('button', { name: 'Jetzt installieren …' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByText('Alle Einträge dieses Geräts sind beim Server.').waitFor();
    await dlg.getByText('keine Windows-Codesignatur', { exact: false }).waitFor();
    await dlg.getByText('Smart App Control', { exact: false }).waitFor();
    await dlg.screenshot({ path: join(OUT, 'w6-dialog.png') });
    const v = await axe(page);
    expect(!v.length, v.join(', '));
  });

  await step('Installieren schreibt die geprüfte Sicherung und übergibt das Setup an den Starter', async () => {
    await page.getByRole('dialog').getByRole('button', { name: 'Installieren' }).click();
    await page.getByText('startet nach der Installation von selbst neu', { exact: false }).waitFor({ timeout: 20_000 });
    const line = server.lines.find((l) => l.startsWith('STARTER: LERNPILOT_UPDATE'));
    expect(line?.includes('LernPilot-Setup-0.7.0-beta.3.exe'), `Zeile: ${line}`);
  });

  await step('Anderes Gerät, dunkel, 390 px: nur Hinweis, Laden und Installieren verweigert der Server', async () => {
    const phone = await signedIn(browser, base, {
      viewport: { width: 390, height: 844 },
      colorScheme: 'dark',
      extraHTTPHeaders: { 'x-forwarded-for': '100.64.0.9' },
      hasTouch: true,
    });
    const ps = section(phone.page);
    await ps.getByText('Installieren geht nur direkt am PC', { exact: false }).waitFor();
    expect(!(await ps.getByRole('button', { name: /installieren …$/ }).count()), 'Installieren-Knopf sichtbar');
    expect(await noSideScroll(phone.page), 'Seite scrollt seitwärts');
    await shot(phone.page, 'w7-handy-dunkel');
    const r = await phone.ctx.request.post(`${base}/api/updates/download`, { data: {}, headers: { origin: base } });
    expect(r.status() === 403, `Laden vom anderen Gerät: ${r.status()}`);
    const v = await axe(phone.page);
    expect(!v.length, v.join(', '));
    expect(!phone.errors.length, phone.errors.join('; '));
    await phone.ctx.close();
  });

  await step('Tastatur: Sprungliste, dann mit Tab zu „Jetzt suchen“', async () => {
    await page.reload(); // the install dialog stays open after the hand-over: the app closes then
    await section(page).getByRole('button', { name: 'Jetzt suchen' }).waitFor(); // the section has loaded
    await page.getByRole('button', { name: 'Version und Updates' }).focus();
    await page.keyboard.press('Enter');
    const heading = await page.evaluate(
      () => `${document.activeElement?.tagName}:${document.activeElement?.textContent}`,
    );
    expect(heading === 'H2:Version und Updates', `Fokus nach dem Sprung: ${heading}`);
    let found = false;
    const seen = [];
    for (let i = 0; i < 40 && !found; i++) {
      await page.keyboard.press('Tab');
      const t = await page.evaluate(
        () => `${document.activeElement?.tagName}:${document.activeElement?.textContent?.trim().slice(0, 30)}`,
      );
      seen.push(t);
      found = t === 'BUTTON:Jetzt suchen';
    }
    expect(found, `nicht erreicht: ${seen.join(' | ')}`);
  });

  await step('Keine Fehler in der Browser-Konsole (Windows)', async () => expect(!errors.length, errors.join('; ')));
  await ctx.close();
  await stopServer(server);

  // the setup ran: the same data, now with 0.7.0-beta.3
  const after = startServer(port, 'windows', server.home, '0.7.0-beta.3');
  await after.ready;
  const a = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await a.request.post(`${base}/api/login`, { data: { password: PASSWORD }, headers: { origin: base } });
  const ap = await a.newPage();
  await step('Nach dem Update: einmal oben der Hinweis, in den Einstellungen Ergebnis und Rückweg', async () => {
    await ap.goto(`${base}/`);
    await ap.getByText('Aktualisiert auf 0.7.0-beta.3.', { exact: false }).waitFor();
    await ap.locator('.lp-main > .lp-banner').screenshot({ path: join(OUT, 'w8-startseite.png') });
    await ap.getByRole('link', { name: 'Was ist neu?' }).click();
    await ap.getByRole('button', { name: 'Version und Updates' }).click();
    const as = section(ap);
    await as.getByText('Aktualisiert auf 0.7.0-beta.3.').waitFor();
    await as.getByRole('button', { name: '0.7.0-beta.2 wieder installieren …' }).waitFor();
    await shot(ap, 'w9-nach-update');
    await ap.goto(`${base}/#/suche`);
    await ap.waitForTimeout(500);
    expect(!(await ap.getByText('Aktualisiert auf 0.7.0-beta.3.').count()), 'Hinweis bleibt nach dem Ansehen stehen');
  });
  await step('Rückweg: vorige Version wieder installieren übergibt deren geprüftes Setup', async () => {
    await ap.goto(`${base}/#/einstellungen`);
    await ap.getByRole('button', { name: 'Version und Updates' }).click();
    await section(ap).getByRole('button', { name: '0.7.0-beta.2 wieder installieren …' }).click();
    const dlg = ap.getByRole('dialog');
    await dlg.getByText('0.7.0-beta.2 wieder installieren?').waitFor();
    await dlg.getByRole('button', { name: 'Installieren' }).click();
    await ap.getByText('startet nach der Installation von selbst neu', { exact: false }).waitFor({ timeout: 20_000 });
    const line = after.lines.find((l) => l.startsWith('STARTER: LERNPILOT_UPDATE'));
    expect(line?.includes('LernPilot-Setup-0.7.0-beta.2.exe'), `Zeile: ${line}`);
  });
  await a.close();
  await stopServer(after);

  // that setup did not finish: still 0.7.0-beta.3
  const failed = startServer(port, 'windows', server.home, '0.7.0-beta.3');
  await failed.ready;
  const f = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
  await f.request.post(`${base}/api/login`, { data: { password: PASSWORD }, headers: { origin: base } });
  const fp = await f.newPage();
  await step('Nicht abgeschlossenes Update wird gemeldet (dunkel)', async () => {
    await fp.goto(`${base}/`);
    await fp.getByText('wurde nicht abgeschlossen', { exact: false }).first().waitFor();
    await fp.locator('.lp-main > .lp-banner').screenshot({ path: join(OUT, 'w10-nicht-abgeschlossen.png') });
    const v = await axe(fp);
    expect(!v.length, v.join(', '));
  });
  await f.close();
  await stopServer(failed);
}

// ---- Docker: informs only --------------------------------------------------------------------------------------
{
  const port = 8447;
  const base = `http://localhost:${port}`;
  const server = startServer(port, 'docker');
  await server.ready;
  const { ctx, page, errors } = await signedIn(browser, base);
  const s = section(page);
  await step('Docker: Hinweis mit den Befehlen, ohne Laden oder Installieren', async () => {
    await s.getByRole('button', { name: 'Nein, ich suche selbst' }).click();
    await s.getByRole('button', { name: 'Jetzt suchen' }).click();
    await s.getByText('0.7.0-beta.3 ist verfügbar').waitFor();
    const cmd = await s.locator('pre').innerText();
    expect(/docker load -i lernpilot-0\.7\.0-beta\.3-(amd64|arm64)\.tar/.test(cmd), cmd);
    expect(cmd.includes('docker compose up -d'), cmd);
    expect(!(await s.getByRole('button', { name: 'Update laden' }).count()), 'Laden-Knopf bei Docker');
    expect(!(await s.getByText('Ohne Verbindung').count()), 'Dateiauswahl bei Docker');
    await shot(page, 'd1-docker');
    const v = await axe(page);
    expect(!v.length, v.join(', '));
  });
  await step('Privates Repository: Mit GitHub verbinden zeigt den Code und danach das Konto', async () => {
    await s.getByRole('button', { name: 'Mit GitHub verbinden' }).click();
    await s.getByText('WDJB-MJHT').waitFor();
    await shot(page, 'd2-code');
    await s.getByText('Verbunden als').waitFor({ timeout: 30_000 });
    await s.getByRole('button', { name: 'Verbindung trennen' }).waitFor();
  });
  await step('Keine Fehler in der Browser-Konsole (Docker)', async () => expect(!errors.length, errors.join('; ')));
  await ctx.close();
  await stopServer(server);
}

await browser.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length} von ${results.length} bestanden. Bilder: ${OUT}`);
process.exit(failed.length ? 1 : 0);
