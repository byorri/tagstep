import { describe, expect, it } from 'vitest';
import {
  annotationsSvg,
  cleanAnnotationsProp,
  fromView,
  MAX_PEN_POINTS,
  parseAnnotations,
  type Shape,
  toView,
  viewHeight,
} from '../shared/annotations.ts';
import { DOC_FORMAT } from '../shared/document.ts';
import { toMarkdown } from '../shared/markdown.ts';
import { image, makeApp } from './helpers.ts';

const marks = (shapes: unknown[], aspect = 0.5) => JSON.stringify({ aspect, shapes });
const rect = {
  type: 'rect',
  color: '#d6362a',
  width: 0.004,
  pts: [
    [0.1, 0.2],
    [0.4, 0.5],
  ],
};
const label = (text: string) => ({ type: 'text', color: '#1f6fd1', width: 0.004, pts: [[0.5, 0.5]], text });

describe('Bildmarkierungen', () => {
  it('was der Editor zeichnet, übersteht das Speichern vollständig', () => {
    const h = viewHeight(0.5);
    // a pen line with far more pointer samples than kept, partly dragged outside the picture
    const pen = {
      type: 'pen' as const,
      color: '#1f6fd1',
      width: 4,
      pts: Array.from({ length: 5000 }, (_, i): [number, number] => [i / 2 - 200, (i % 50) * 20]),
    };
    const box = toView(rect as Shape, h);
    const moved = { ...box, pts: box.pts.map(([x, y]): [number, number] => [x + 3000, y]) };
    const stored = cleanAnnotationsProp(
      JSON.stringify({ aspect: 0.5, shapes: [pen, moved].map((s) => fromView(s, h)) }),
    );
    const back = parseAnnotations(stored)?.shapes ?? [];
    expect(back).toHaveLength(2);
    expect(back[0].pts.length).toBeLessThanOrEqual(2000);
    expect(back[0].pts.at(-1)).toEqual(fromView(pen, h).pts.at(-1)); // the line still ends where it was drawn
  });
  it('eine lange Stiftlinie wird für jede Länge auf höchstens MAX_PEN_POINTS ausgedünnt', () => {
    for (const n of [2000, 2001, 3999, 4000, 4001, 6001, 9999]) {
      const pen = {
        type: 'pen' as const,
        color: '#1f6fd1',
        width: 4,
        pts: Array.from({ length: n }, (_, i): [number, number] => [i % 900, 10]),
      };
      const kept = fromView(pen, 500).pts;
      expect(kept.length, `${n} Punkte`).toBeLessThanOrEqual(MAX_PEN_POINTS);
      expect(
        parseAnnotations(JSON.stringify({ aspect: 0.5, shapes: [fromView(pen, 500)] }))?.shapes,
        `${n} Punkte`,
      ).toHaveLength(1);
    }
  });
  it('behält nur bekannte Formen, Farben und Zahlen', () => {
    expect(parseAnnotations(marks([rect]))?.shapes).toEqual([rect]);
    expect(cleanAnnotationsProp('')).toBe('');
    expect(cleanAnnotationsProp('{kaputt')).toBe('');
    expect(cleanAnnotationsProp(marks([]))).toBe('');
    // a broken shape is left out, the good ones next to it stay
    for (const bad of [
      { ...rect, type: 'script' },
      { ...rect, color: 'red' },
      { ...rect, color: '#d6362a" onload="alert(1)' },
      { ...rect, width: 'x' },
      { ...rect, width: 1 },
      { ...rect, pts: [[0.1, 0.2]] },
      {
        ...rect,
        pts: [
          [0.1, 0.2],
          [Number.NaN, 0.5],
        ],
      },
      {
        ...rect,
        pts: [
          [0.1, 0.2],
          [99, 0.5],
        ],
      },
      label(''),
    ])
      expect(parseAnnotations(marks([rect, bad]))?.shapes, JSON.stringify(bad)).toEqual([rect]);
    expect(cleanAnnotationsProp(marks([rect], 0))).toBe('');
    // a long label is cut, not dropped
    expect(parseAnnotations(marks([label('x'.repeat(500))]))?.shapes[0].text).toHaveLength(120);
  });

  it('zeichnet Text als Text, nie als Markup', () => {
    const a = parseAnnotations(marks([label('<img src=x onerror=alert(1)> & "zitat"')]));
    const svg = annotationsSvg(a as NonNullable<typeof a>);
    expect(svg).not.toContain('<img');
    expect(svg).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;zitat&quot;');
  });

  it('rechnet zwischen Bildkoordinaten und Zeichenfläche verlustfrei um', () => {
    const h = viewHeight(0.5625);
    const back = fromView(toView(rect as never, h), h);
    expect(back).toEqual(rect);
  });

  it('speichert Markierungen geprüft, findet ihre Texte und nennt sie im Markdown', async () => {
    const { app, h } = await makeApp();
    const value = marks([rect, label('Hier klicken')]);
    const doc = [
      {
        ...image('i1', '/files/abc.png', 'Einstellungen'),
        props: { ...image('i1', '', '').props, url: '/files/abc.png', annotations: value },
      },
    ];
    const put = await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: 0, doc },
    });
    expect(put.statusCode).toBe(200);
    const day = (await app.inject({ method: 'GET', url: '/api/days/2026-12-14', headers: h })).json();
    expect(parseAnnotations(day.doc[0].props.annotations)?.shapes).toHaveLength(2);
    const found = (await app.inject({ method: 'GET', url: '/api/search?q=klicken', headers: h })).json();
    expect(found.results.map((r: { id: string }) => r.id)).toEqual(['i1']);
    const md = toMarkdown(day.doc);
    expect(md).toContain('*In Tagstep mit 2 Markierungen: „Hier klicken“*');

    // a broken value from a client is dropped, the picture stays
    const bad = [
      { ...doc[0], props: { ...doc[0].props, annotations: marks([{ ...rect, color: 'url(javascript:x)' }]) } },
    ];
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: DOC_FORMAT, baseRevision: day.revision, doc: bad },
    });
    const after = (await app.inject({ method: 'GET', url: '/api/days/2026-12-14', headers: h })).json();
    expect(after.doc[0].props.annotations).toBe('');
    expect(after.doc[0].props.url).toBe('/files/abc.png');
  });
});
