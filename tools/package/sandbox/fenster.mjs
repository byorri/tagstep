// Drives the window of the installed Windows app (test-fenster.ps1 opened it with a debug port): scripts that hang again
// and again, heavy CSS beside a run, writing meanwhile, the bug report. Only the app's own node.exe, no packages.
//   node fenster.mjs <app address> <password> <debug port> <folder for pictures>
// One line per check, like Test-Step of hilfen.ps1; exit code = number of failures.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [BASE, password, port, out] = process.argv.slice(2);
const DEBUG = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
async function check(name, test) {
  try {
    const note = await test();
    console.log(`OK      ${name}${note ? ` (${note})` : ''}`);
  } catch (e) {
    fails++;
    console.log(`FEHLER  ${name}: ${e.message}`);
  }
}
const assert = (ok, text) => {
  if (!ok) throw new Error(text);
};
async function until(what, ms, test) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await test()) return Date.now() - t;
    await sleep(100);
  }
  throw new Error(`${what}: nicht nach ${ms / 1000} s`);
}
async function connect(url) {
  const ws = new WebSocket(url);
  const waiting = new Map();
  ws.onmessage = (e) => {
    const { id, result, error } = JSON.parse(e.data);
    waiting.get(id)?.(error ? { failed: error.message } : result);
    waiting.delete(id);
  };
  await new Promise((resolve, reject) => Object.assign(ws, { onopen: resolve, onerror: reject }));
  let n = 0;
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      waiting.set(++n, resolve);
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  return Object.assign(send, { close: () => ws.close() });
}
const json = async (path) => (await fetch(DEBUG + path)).json();
// the first start of Edge on a fresh Windows takes its time
await until('Edge mit Debug-Port', 90000, () => json('/json/version').then(Boolean, () => false));
const root = await connect((await json('/json/version')).webSocketDebuggerUrl);
let target;
await until('App-Fenster', 20000, async () => {
  target = (await json('/json/list')).find((t) => t.type === 'page' && t.url.startsWith(BASE));
  return target;
});
const send = await connect(target.webSocketDebuggerUrl);
const run = async (fn, ...args) => {
  const r = await send('Runtime.evaluate', {
    expression: `(${fn})(...${JSON.stringify(args)})`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.failed || r.exceptionDetails) throw new Error(r.failed ?? r.exceptionDetails.exception?.description);
  return r.result.value;
};
// the window may be there before the page in it
await until('App im Fenster geladen', 60000, () =>
  run((base) => location.origin === base && !!document.querySelector('input[type=password]'), BASE).catch(() => false),
);
const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

const block = (type, id, props, text) => ({ id, type, props, content: text === undefined ? undefined : [{ type: 'text', text, styles: {} }], children: [] });
const code = (id, language, text) => block('codeBlock', id, { language }, text);
const heading = (id, text) => block('heading', id, { level: 2 }, text);
const preview = (id) => block('codePreview', id, { height: 320 });
const put = async (day, doc) => {
  const status = await run(
    async (day, doc) => {
      const { revision } = await (await fetch('/api/days/' + day)).json();
      const body = JSON.stringify({ format: 4, baseRevision: revision ?? 0, doc, meta: {} });
      return (await fetch('/api/days/' + day, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body })).status;
    },
    day,
    doc,
  );
  assert(status === 200, `Tag ${day} nicht gespeichert: ${status}`);
};
const open = async (day, previews) => {
  await run((url) => location.assign(url), `${BASE}/#/tag/${day}`);
  await run(() => location.reload());
  await sleep(500);
  await until(`Tag ${day} offen`, 20000, () => run((n) => document.querySelectorAll('.lp-preview').length === n, previews).catch(() => false));
};
const text = (i) => run((i) => document.querySelectorAll('.lp-preview')[i]?.textContent ?? '', i);
const press = (i, label) =>
  run(
    (i, label) =>
      [...document.querySelectorAll('.lp-preview')[i].querySelectorAll('button')].find((el) => el.textContent.includes(label)).click(),
    i,
    label,
  );
const cpu = async () =>
  new Map((await root('SystemInfo.getProcessInfo')).processInfo.filter((p) => p.type === 'renderer').map((p) => [p.id, p.cpuTime]));
/** Is there a preview whose own document has this text? The previews run in their own process, each is its own target. */
const frameShows = async (words) => {
  for (const t of (await json('/json/list')).filter((t) => t.type === 'iframe')) {
    const frame = await connect(t.webSocketDebuggerUrl).catch(() => null);
    const ask = frame?.('Runtime.evaluate', { expression: 'document.body.innerText' });
    const r = await Promise.race([ask, sleep(1000)]); // a hung one never answers
    frame?.close(); // an attached debugger must not influence what is measured
    if (r?.result?.value?.includes(words)) return true;
  }
  return false;
};
const busy = async () => {
  const a = await cpu();
  await sleep(500);
  const now = await cpu();
  return [...now.keys()].filter((id) => now.get(id) - (a.get(id) ?? 0) > 0.3);
};
const watchPauses = () =>
  run(() => {
    let last = performance.now();
    window.longest = 0;
    setInterval(() => {
      window.longest = Math.max(window.longest, performance.now() - last);
      last = performance.now();
    }, 20);
  });
const longest = async () => Math.round(await run(() => window.longest));

await check('App-Fenster: Anmeldung', async () => {
  const status = await run(
    async (password) =>
      (await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) })).status,
    password,
  );
  assert(status === 200, `Status ${status}`);
  return `${(await json('/json/version')).Browser}, eigenes Fenster ohne Adressleiste: ${await run(() => matchMedia('(display-mode: standalone)').matches || !window.locationbar.visible)}`;
});

const HANG = '2026-10-05';
const HEAVY = '2026-10-08';
await check('Hängendes Skript viermal hintereinander: jedes Mal beendet, anderes Skript läuft, Vorschauen kommen wieder', async () => {
  await put(HANG, [
    heading('h1', 'Hänger'),
    code('js1', 'javascript', "/(a+)+$/.test('a'.repeat(40) + '!');"),
    preview('p1'),
    heading('h2', 'Ordentlich'),
    code('js2', 'javascript', "document.body.append('läuft');\nconsole.log('läuft ' + Math.round(performance.timeOrigin));"),
    preview('p2'),
    heading('h3', 'Nur HTML'),
    code('html', 'html', '<p>bleibt sichtbar</p>'),
    preview('p3'),
    block('paragraph', 'text', {}, 'Mitschrift'),
  ]);
  await open(HANG, 3);
  await watchPauses();
  const times = [];
  let last = '';
  for (let i = 1; i <= 4; i++) {
    await press(0, 'Ausführen');
    await until('Hänger läuft an', 20000, async () => !(await text(0)).includes('Angehalten') && (await busy()).length);
    const hung = await busy();
    // writing goes on while the script hangs
    await run(() => {
      const editor = document.querySelector('.lp-editor .bn-editor');
      editor.focus();
      const s = getSelection();
      s.selectAllChildren([...editor.querySelectorAll('[data-content-type="paragraph"]')].find((p) => p.textContent.includes('Mitschrift')));
      s.collapseToEnd();
    });
    await send('Input.insertText', { text: ` Runde${i}` });
    await until('angehalten', 20000, async () => (await text(0)).includes('Angehalten'));
    if (i === 1) await shot('fenster-angehalten');
    await press(1, 'Ausführen');
    const started = await until(`Runde ${i}, anderes Skript läuft`, 25000, async () => {
      const m = /läuft \d+/.exec(await text(1))?.[0];
      if (!m || m === last) return false;
      last = m;
      return true;
    });
    const ended = await until(`Runde ${i}, Prozess beendet`, 20000, async () => {
      const now = await cpu();
      return hung.every((id) => !now.has(id));
    });
    await until(`Runde ${i}, HTML-Vorschau zeigt wieder ihren Text`, 20000, () => frameShows('bleibt sichtbar'));
    if (i === 4) {
      await sleep(500);
      await shot('fenster-danach');
    }
    times.push((started + ended) / 1000);
    await press(1, 'Stopp');
  }
  return `je ${times.map((t) => t.toFixed(1)).join(', ')} s`;
});
await check('Währenddessen geschrieben: alles auf dem Server, App bleibt bedienbar', async () => {
  const stood = await longest();
  let doc = '';
  await until('gespeichert', 15000, async () => {
    doc = await run(async (d) => JSON.stringify((await (await fetch('/api/days/' + d)).json()).doc), HANG);
    return doc.includes('Mitschrift Runde1 Runde2 Runde3 Runde4');
  }).catch(() => {
    throw new Error(`Server hat ${/Mitschrift[^"]*/.exec(doc)?.[0]}`);
  });
  assert(stood < 1000, `die App stand ${stood} ms still`);
  return `längster Stillstand ${stood} ms`;
});
await check('Aufwendiges HTML und CSS: ein Skript daneben läuft, App bleibt bedienbar', async () => {
  // no script at all, but thousands of :has() matches laid out again and again
  const rules = Array.from({ length: 400 }, (_, i) => `div:has(> div:nth-child(${i + 2}n) ~ div) div { color: rgb(${i % 255}, 0, 0) }`);
  await put(HEAVY, [
    heading('s1', 'Schwer'),
    code('shtml', 'html', '<div><div><div>x</div><div>y</div></div></div>\n'.repeat(1500)),
    code('scss', 'css', [...rules, 'body { animation: b 0.2s infinite }', '@keyframes b { 50% { font-size: 19px } }'].join('\n')),
    preview('sp'),
    heading('s2', 'Leicht'),
    code('sjs', 'javascript', "console.log('fertig')"),
    preview('lp'),
  ]);
  await open(HEAVY, 2);
  await run(() => document.querySelector('.lp-preview').scrollIntoView({ block: 'center' }));
  await sleep(4000);
  await watchPauses();
  await press(1, 'Ausführen');
  const took = await until('Skript neben schwerem CSS', 40000, async () => /fertig(?!')/.test(await run(() => document.querySelectorAll('.lp-preview')[1]?.querySelector('.lp-preview__log')?.textContent ?? '')));
  const stood = await longest();
  await shot('fenster-aufwendig');
  assert(stood < 1500, `die App stand ${stood} ms still`);
  return `lief nach ${(took / 1000).toFixed(1)} s, längster Stillstand ${stood} ms`;
});
await check('Fehlerbericht in der Windows-App: Version, Node.js, nichts Privates', async () => {
  await run((url) => location.assign(url), `${BASE}/#/einstellungen`);
  await until('Einstellungen', 15000, () => run(() => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Fehlerbericht')));
  await run(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Fehlerbericht').click());
  let shown = '';
  await until('Vorschau', 10000, async () => {
    shown = await run(() => document.querySelector('dialog.lp-report pre')?.textContent ?? '');
    return shown.includes('Node.js');
  });
  await sleep(300);
  await shot('fenster-fehlerbericht');
  assert(shown.includes('Windows-App') && shown.includes(process.version.slice(1)), 'Angaben fehlen');
  for (const secret of [password, 'Mitschrift', 'Runde1', process.env.USERNAME, process.env.COMPUTERNAME, 'AppData'])
    assert(!shown.includes(secret), `enthält ${secret}`);
  return `Node.js ${process.version}`;
});
// leaves a stopped script on the screen for the picture of the whole window
await open(HANG, 3).catch(() => {});
await press(0, 'Ausführen').catch(() => {});
await until('angehalten', 20000, async () => (await text(0)).includes('Angehalten')).catch(() => {});
process.exit(fails);
