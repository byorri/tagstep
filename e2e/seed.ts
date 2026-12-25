// Synthetic test data for the end-to-end suite: one lesson day (14.12.2026) with headings and #topics, lists,
// markers of every kind, an answered question and five generated "screenshots". Written for the tests only;
// no personal notes, so the suite runs in any copy of the source. Usage: node e2e/seed.ts (LERNPILOT_HOME set).
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { addRevision, getDay, openDb, saveDay } from '../server/db.ts';
import { storeFile } from '../server/files.ts';
import { runningServer } from '../server/instance.ts';

const SEED_DATE = '2026-12-14';

const home = process.env.LERNPILOT_HOME;
if (!home) {
  console.error('LERNPILOT_HOME fehlt: die Testdaten gehören in einen eigenen Datenordner.');
  process.exit(1);
}
if (runningServer(home)) {
  console.error('Tagstep läuft mit diesem Datenordner. Bitte zuerst beenden.');
  process.exit(1);
}

/** A PNG that looks like a small editor window: a title bar and coloured lines of "code". */
function screenshot(seed: number, width = 960, height = 540): Buffer {
  const bg = [30, 34, 40];
  const colours = [
    [86, 156, 214],
    [206, 145, 120],
    [181, 206, 168],
    [197, 134, 192],
  ];
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3); // filter byte 0, then RGB
    const line = Math.floor((y - 48) / 26);
    const inText = y >= 48 && (y - 48) % 26 < 14;
    const len = 120 + ((line * 7919 + seed * 104729) % 560);
    const indent = 40 + ((line + seed) % 3) * 24;
    for (let x = 0; x < width; x++) {
      let c = bg;
      if (y < 32) c = [52, 58, 66];
      else if (inText && x >= indent && x < indent + len) c = colours[(line + seed + Math.floor(x / 90)) % 4];
      row.set(c, 1 + x * 3);
    }
    rows.push(row);
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8 bit, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const t = (text: string, styles: Record<string, unknown> = {}) => ({ type: 'text', text, styles });
const block = (
  id: string,
  type: string,
  content: unknown[] | undefined,
  props: Record<string, unknown> = {},
  children: unknown[] = [],
) => ({ id, type, props, content, children });
const p = (id: string, ...c: unknown[]) => block(id, 'paragraph', c);
const li = (id: string, text: string) => block(id, 'bulletListItem', [t(text)]);
const h = (id: string, text: string) => block(id, 'heading', [t(text)], { level: 2 });
const note = (id: string, kind: string, text: string, props: Record<string, unknown> = {}, children: unknown[] = []) =>
  block(id, 'callout', [t(text)], { kind, source: '', ...props }, children);

mkdirSync(home, { recursive: true });
const db = openDb(join(home, 'lernpilot.db'));
if (getDay(db, SEED_DATE)?.doc.length) {
  console.log(`Der ${SEED_DATE} hat schon Inhalt. Nichts geändert.`);
  process.exit(0);
}
let n = 0;
const img = (id: string, caption: string) => {
  const data = screenshot(++n);
  const name = createHash('sha256').update(data).digest('hex') + '.png';
  storeFile(db, home, name, data);
  return block(id, 'image', undefined, {
    url: '/files/' + name,
    name: `bild-${n}.png`,
    caption,
    showPreview: true,
    previewWidth: 720,
  });
};

const doc = [
  h('s-h-form', 'Formulare #html #formulare'),
  li('s-form-1', 'Jedes Eingabefeld bekommt ein label mit passendem for-Attribut.'),
  li('s-form-2', 'Mit Flexbox stehen Beschriftung und Feld nebeneinander.'),
  img('s-img-1', 'Anmeldeformular im Browser'),
  note('s-korr-1', 'korrektur', 'required prüft nur im Browser; der Server prüft jede Eingabe noch einmal.', {
    source: 'MDN',
  }),
  note('s-frage-1', 'frage', 'Wann nehme ich button statt input?', { status: 'geklaert' }, [
    p('s-frage-1-a', t('Fast immer, denn in button passt auch ein Symbol.')),
  ]),
  h('s-h-term', 'Terminal #werkzeuge'),
  p('s-term-1', t('Die Pfeiltaste nach oben holt den letzten Befehl zurück.')),
  p('s-term-2', t('npm create vite@latest pflanzenliste', { code: true })),
  img('s-img-2', 'Ausgabe im Terminal'),
  h('s-h-tab', 'Tabellen gestalten #css #tabellen'),
  img('s-img-3', 'Gießplan als Tabelle'),
  p('s-tab-1', t('Mit border-collapse: collapse werden doppelte Rahmenlinien zu einer.')),
  note('s-erkl-1', 'erklaerung', 'scope="col" sagt dem Screenreader, welche Zellen zu einer Überschrift gehören.', {
    source: 'Lernvideo',
  }),
  h('s-h-arr', 'Arrays #javascript #arrays'),
  img('s-img-4', 'Liste der Pflanzen aus der Kiste, nach Gießtag sortiert'),
  p('s-arr-1', t('filter liefert ein neues Array, das alte bleibt unverändert.')),
  p('s-arr-2', t('sort ändert das Array selbst, toSorted gibt eine Kopie zurück.')),
  note('s-merk-1', 'merksatz', 'map gibt immer genauso viele Elemente zurück, wie das Array hat.'),
  img('s-img-5', 'Ergebnis von map in der Konsole'),
  note('s-korr-2', 'korrektur', 'forEach gibt nichts zurück, dafür gibt es map.', {
    source: 'MDN',
  }),
];

const r = saveDay(db, SEED_DATE, 0, doc as never, { modul: 'HTML-Formulare, Tabellen, Arrays' });
if (!r.ok) {
  console.error('Speichern abgelehnt (Revision geändert).');
  process.exit(1);
}
addRevision(db, SEED_DATE, { revision: r.revision, doc: doc as never, meta: {} }, 'import');
db.close();
console.log(`Testtag ${SEED_DATE} angelegt: ${doc.length} Blöcke, ${n} Bilder, Revision ${r.revision}. Daten: ${home}`);
