// Synthetic notes for backup and restore checks: every kind of data a backup has to carry. No personal content.
// Used by the unit tests (app.inject) and by e2e/restore-portability.mjs (a real server, Windows or Docker).
import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { DOC_FORMAT } from '../shared/document.ts';

export type Call = (
  method: string,
  url: string,
  body?: unknown,
  contentType?: string,
) => Promise<{ status: number; json: unknown }>;

/** A small real PNG; each seed gives other pixels, so another file name (SHA-256). */
export function png(seed: number, width = 48, height = 32): Buffer {
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++)
      row.set([(x * 5 + seed * 40) % 256, (y * 7 + seed * 13) % 256, seed % 256], 1 + x * 3);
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
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

export const fileName = (data: Buffer, ext: string) => `${createHash('sha256').update(data).digest('hex')}.${ext}`;

const t = (text: string) => ({ type: 'text', text, styles: {} });
const para = (id: string, text: string) => ({ id, type: 'paragraph', props: {}, content: [t(text)], children: [] });
const callout = (
  id: string,
  kind: string,
  text: string,
  props: Record<string, unknown> = {},
  children: unknown[] = [],
) => ({
  id,
  type: 'callout',
  props: { kind, ...props },
  content: [t(text)],
  children,
});

export const FIXTURE_DAYS = ['2026-12-14', '2026-12-15', '2026-12-16'];

/**
 * Writes the notes through the API, as the app does: pictures (one with markings), a PDF, a link to a picture in
 * the text, questions (open and answered), key sentences, topics, a picture that is only a web link, versions
 * (automatic before a big deletion, a conflict copy), ratings and shared settings.
 */
export async function seedNotes(call: Call): Promise<{ files: string[] }> {
  const pictures = [png(1), png(2), png(3), png(4)];
  const files = [...pictures.map((p) => fileName(p, 'png')), fileName(PDF, 'pdf')];
  for (const [i, data] of [...pictures, PDF].entries()) {
    const r = await call('PUT', `/files/${files[i]}`, data, i < pictures.length ? 'image/png' : 'application/pdf');
    if (r.status >= 300) throw new Error(`Upload ${files[i]}: ${r.status} ${JSON.stringify(r.json)}`);
  }
  const marks = JSON.stringify({
    aspect: 1.5,
    shapes: [
      {
        type: 'rect',
        color: '#d6362a',
        width: 3,
        pts: [
          [0.1, 0.1],
          [0.5, 0.6],
        ],
      },
      { type: 'text', color: '#1f6fd1', width: 3, pts: [[0.6, 0.2]], text: 'Hauptachse' },
    ],
  });
  const days: Record<string, unknown[]> = {
    '2026-12-14': [
      { id: 'h1', type: 'heading', props: { level: 2 }, content: [t('Flexbox #css')], children: [] },
      para('p1', 'justify-content verteilt auf der Hauptachse #layout'),
      {
        id: 'i1',
        type: 'image',
        props: { url: `/files/${files[0]}`, caption: 'Markiertes Beispiel', annotations: marks },
        children: [],
      },
      callout('q1', 'frage', 'Wann nimmt man Grid statt Flexbox?', { status: 'offen' }, [
        para('a1', 'Bei zwei Achsen.'),
      ]),
      callout('m1', 'merksatz', 'Flex-Container ordnen ihre Kinder in einer Achse an.'),
      { id: 'f1', type: 'file', props: { url: `/files/${files[4]}`, name: 'skript.pdf' }, children: [] },
      {
        id: 'p2',
        type: 'paragraph',
        props: {},
        content: [t('Tafelbild: '), { type: 'link', href: `/files/${files[1]}`, content: [t('Foto')] }],
        children: [],
      },
    ],
    '2026-12-15': [
      { id: 'h2', type: 'heading', props: { level: 2 }, content: [t('Media Queries #css')], children: [] },
      { id: 'i2', type: 'image', props: { url: `/files/${files[2]}`, caption: 'Breakpoints' }, children: [] },
      callout('q2', 'frage', 'Was bedeutet min-width?', { status: 'geklaert' }, [para('a2', 'Ab dieser Breite.')]),
      {
        id: 'i3',
        type: 'image',
        props: { url: 'https://example.org/aus-dem-netz.png', caption: 'nur verlinkt' },
        children: [],
      },
    ],
    '2026-12-16': [para('p3', `Langer Text ${'mit vielen Wörtern '.repeat(60)}`)],
  };
  for (const [date, doc] of Object.entries(days)) {
    const r = await call('PUT', `/api/days/${date}`, {
      format: DOC_FORMAT,
      baseRevision: 0,
      doc,
      meta: { modul: 'Webentwicklung' },
    });
    if (r.status !== 200) throw new Error(`Tag ${date}: ${r.status} ${JSON.stringify(r.json)}`);
  }
  // a big deletion keeps the text before it as a version; an offline device adds a conflict copy
  await call('PUT', '/api/days/2026-12-16', {
    format: DOC_FORMAT,
    baseRevision: 1,
    doc: [
      para('p3', 'Kurz.'),
      { id: 'i4', type: 'image', props: { url: `/files/${files[3]}`, caption: '' }, children: [] },
    ],
  });
  await call('POST', '/api/days/2026-12-16/conflict-copy', {
    format: DOC_FORMAT,
    baseRevision: 1,
    doc: [para('p3', 'Offline geschrieben')],
  });
  for (const [id, rating] of [
    ['q1', 'unsicher'],
    ['m1', 'gewusst'],
  ]) {
    const r = await call('POST', `/api/review/${id}`, { rating });
    if (r.status !== 200) throw new Error(`Bewertung ${id}: ${r.status}`);
  }
  const prefs = await call('PUT', '/api/preferences', {
    codeLanguages: { enabled: ['html', 'css', 'javascript', 'python'], preferred: 'python' },
  });
  if (prefs.status !== 200) throw new Error(`Einstellungen: ${prefs.status} ${JSON.stringify(prefs.json)}`);
  return { files };
}
