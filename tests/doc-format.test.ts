// An app that does not know the current document format must not overwrite a day: it would drop
// what it cannot show (image markings, Wiedervorlage) without anyone noticing.
import { describe, expect, it } from 'vitest';
import { DOC_FORMAT } from '../shared/document.ts';
import { makeApp, para } from './helpers.ts';

const marked = {
  id: 'img',
  type: 'image',
  props: {
    url: '/files/a.png',
    annotations: JSON.stringify({
      aspect: 0.5,
      shapes: [
        {
          type: 'rect',
          color: '#d6362a',
          width: 0.004,
          pts: [
            [0.1, 0.1],
            [0.5, 0.5],
          ],
        },
      ],
    }),
  },
  children: [],
};

describe('Dokumentformat', () => {
  it('weist ganze Tage von einer älteren App ab, Kopien nicht', async () => {
    const { app, h } = await makeApp();
    const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/days/2026-12-14', headers: h, payload });
    expect((await put({ format: DOC_FORMAT, baseRevision: 0, doc: [para('a', 'davor'), marked] })).statusCode).toBe(
      200,
    );

    // what 0.3.1 sends: no format, and the image without its markings
    const old = await put({
      baseRevision: 1,
      doc: [para('a', 'davor geändert'), { ...marked, props: { url: '/files/a.png' } }],
    });
    expect(old.statusCode).toBe(426);
    expect(old.json().error).toMatch(/neu laden/);
    const stored = (await app.inject({ url: '/api/days/2026-12-14', headers: h })).json();
    expect(stored.revision).toBe(1);
    expect(stored.doc[1].props.annotations).toBe(marked.props.annotations);

    // the old app then keeps its text as a copy: that adds a version, it replaces nothing
    const copy = await app.inject({
      method: 'POST',
      url: '/api/days/2026-12-14/conflict-copy',
      headers: h,
      payload: { baseRevision: 1, doc: [para('a', 'davor geändert')] },
    });
    expect(copy.statusCode).toBe(200);
    expect(await put({ format: DOC_FORMAT + 1, baseRevision: 1, doc: [] }).then((r) => r.statusCode)).toBe(426);
  });
});

describe('Live-Vorschau (Format 4)', () => {
  it('nimmt nur die Höhe an und lehnt Text ab', async () => {
    const { makeApp: make, para: p } = await import('./helpers.ts');
    const { app, h } = await make();
    const put = (doc: unknown[], baseRevision = 0) =>
      app.inject({
        method: 'PUT',
        url: '/api/days/2026-12-14',
        headers: h,
        payload: { format: DOC_FORMAT, baseRevision, doc },
      });
    const ok = await put([
      p('a', 'x'),
      { id: 'v', type: 'codePreview', props: { height: 99999, src: 'javascript:x' }, children: [] },
    ]);
    expect(ok.statusCode).toBe(200);
    const day = await app.inject({ url: '/api/days/2026-12-14', headers: h });
    expect(day.json().doc[1].props).toEqual({ height: 320 });
    const bad = await put(
      [{ id: 'v', type: 'codePreview', props: {}, content: [{ type: 'text', text: 'x', styles: {} }], children: [] }],
      1,
    );
    expect(bad.statusCode).toBe(400);
    // an open 0.5 tab (format 3) would drop the preview when it saves: it must reload first
    const old = await put([p('a', 'x')], 1);
    expect(old.statusCode).toBe(200);
    const from05 = await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: { format: 3, baseRevision: 2, doc: [p('a', 'x')] },
    });
    expect(from05.statusCode).toBe(426);
  });
});
