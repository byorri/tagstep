import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Writable } from 'node:stream';
import { strToU8, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { markedPictureSvg, parseAnnotations } from '../shared/annotations.ts';
import { isoWeek } from '../shared/calendar.ts';
import type { Block } from '../shared/document.ts';
import { toMarkdown } from '../shared/markdown.ts';
import { APP_NAME } from '../shared/product.ts';
import { filesDir, MIME, parseFileName } from './files.ts';
import type { DateRange } from './validation.ts';

const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

export function dayTitle(date: string): string {
  const d = new Date(date + 'T00:00:00Z');
  const wd = WEEKDAYS[(d.getUTCDay() + 6) % 7];
  return `${wd}, ${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`;
}

/**
 * Stored files a document refers to anywhere: images and attachments, links in text and table cells,
 * answers inside questions. Only names of the store's own form count.
 */
function fileNames(doc: Block[], into = new Set<string>()): Set<string> {
  for (const m of JSON.stringify(doc).matchAll(/\/files\/([a-f0-9]{64}\.[a-z]+)/g))
    if (parseFileName(m[1])) into.add(m[1]);
  return into;
}

/** The picture of an image block with its markings drawn in, as a standalone SVG; null without markings or file. */
function markedPicture(home: string, b: Block): string | null {
  const marks = parseAnnotations(b.props?.annotations);
  const name = /^\/files\/(.+)$/.exec(String(b.props?.url ?? ''))?.[1] ?? '';
  const file = parseFileName(name);
  if (!marks || !file || file.ext === 'pdf') return null;
  const path = join(filesDir(home), name);
  if (!existsSync(path)) return null;
  return markedPictureSvg(marks, `data:${MIME[file.ext]};base64,${readFileSync(path).toString('base64')}`);
}

/**
 * Streams an open export: Markdown per day (tage/<Jahr>/KW<nn>/<Datum>.md), the images in bilder/,
 * and the raw data as JSON. Readable without the app. With a range only those days and their images.
 */
export async function writeExport(db: DatabaseSync, home: string, out: Writable, range?: DateRange): Promise<void> {
  const zip = new Zip();
  const done = new Promise<void>((resolve, reject) => {
    zip.ondata = (err, chunk, final) => {
      if (err) return reject(err);
      out.write(Buffer.from(chunk));
      if (final) {
        out.end();
        resolve();
      }
    };
  });
  const addText = (name: string, text: string) => {
    const f = new ZipDeflate(name, { level: 6 });
    zip.add(f);
    f.push(strToU8(text), true);
  };

  const days = db
    .prepare('SELECT date, revision, doc, meta, updated_at FROM days WHERE date BETWEEN ? AND ? ORDER BY date')
    .all(range?.from ?? '0000-01-01', range?.to ?? '9999-12-31') as {
    date: string;
    revision: number;
    doc: string;
    meta: string;
    updated_at: string;
  }[];
  addText(
    'LIESMICH.md',
    `# ${APP_NAME}-Export\n\nErstellt ${new Date().toISOString()}${range ? `, Zeitraum ${range.from} bis ${range.to}` : ''}.\n\n- \`tage/\`: eine Markdown-Datei pro Tag, nach Jahr und Kalenderwoche\n- \`bilder/\`: die Screenshots und Anhänge dieser Tage, unverändert\n- \`bilder/markiert/\`: markierte Bilder mit eingezeichneten Markierungen (SVG, öffnet jeder Browser)\n- \`daten/tagstep.json\`: alle Inhalte im Originalformat (BlockNote-JSON)\n`,
  );
  for (const d of days) {
    const doc = JSON.parse(d.doc) as Block[];
    if (!doc.length) continue;
    const { year, week } = isoWeek(d.date);
    const md = toMarkdown(doc, (u) => u.replace(/^\/files\//, '../../../bilder/'), {
      // a copy of a marked picture with the markings drawn in, one per block (a picture can be marked twice)
      markedPicture: (b) => {
        const svg = markedPicture(home, b);
        if (!svg) return null;
        const path = `bilder/markiert/${d.date}_${b.id.replace(/[^\w-]/g, '_')}.svg`;
        addText(path, svg);
        return `../../../${path}`;
      },
    });
    addText(`tage/${year}/KW${String(week).padStart(2, '0')}/${d.date}.md`, `# ${dayTitle(d.date)}\n\n${md}`);
  }
  addText(
    'daten/tagstep.json',
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        days: days.map((d) => ({
          date: d.date,
          revision: d.revision,
          updatedAt: d.updated_at,
          meta: JSON.parse(d.meta),
          doc: JSON.parse(d.doc),
        })),
      },
      null,
      1,
    ),
  );

  let files = db.prepare('SELECT name FROM files ORDER BY name').all() as { name: string }[];
  if (range) {
    const used = new Set<string>();
    for (const d of days) fileNames(JSON.parse(d.doc) as Block[], used);
    files = files.filter((f) => used.has(f.name));
  }
  for (const { name } of files) {
    const p = join(filesDir(home), name);
    if (!existsSync(p)) continue;
    const entry = new ZipPassThrough('bilder/' + name);
    zip.add(entry);
    await new Promise<void>((resolve, reject) => {
      const s = createReadStream(p);
      s.on('data', (c) => entry.push(new Uint8Array(c as Buffer)));
      s.on('end', () => {
        entry.push(new Uint8Array(0), true);
        resolve();
      });
      s.on('error', reject);
    });
  }
  zip.end();
  await done;
}
