import { describe, expect, it } from 'vitest';
import { DOC_FORMAT } from '../shared/document.ts';
import { callout, heading, makeApp, para } from './helpers.ts';

const answer = (id: string, text: string) => para(id, text);

describe('Wiederholen mit Karteikarten', () => {
  it('macht nur beantwortete Fragen zu Karten, filtert nach Thema und Zeitraum und merkt sich Bewertungen', async () => {
    const { app, h } = await makeApp();
    const put = (date: string, doc: unknown[]) =>
      app.inject({
        method: 'PUT',
        url: '/api/days/' + date,
        headers: h,
        payload: { format: DOC_FORMAT, baseRevision: 0, doc },
      });
    await put('2026-12-14', [
      heading('h1', 'Flexbox #css'),
      callout('q1', 'frage', 'Was macht justify-content?', { status: 'geklaert' }, [
        answer('a1', 'Verteilt auf der Hauptachse.'),
      ]),
      callout('q2', 'frage', 'Noch ohne Antwort?', { status: 'offen' }),
      callout('q3', 'frage', 'Nur leere Antwort?', {}, [answer('a3', '   ')]),
      callout('m1', 'merksatz', 'Flexbox ist eindimensional.'),
    ]);
    await put('2026-12-21', [
      heading('h2', 'Grid #grid'),
      callout('q4', 'frage', 'Was ist fr?', {}, [answer('a4', 'Ein Anteil am freien Platz.')]),
    ]);
    const get = async (q: string) =>
      (await app.inject({ method: 'GET', url: '/api/review?' + q, headers: h })).json() as {
        id: string;
        kind: string;
        heading: string;
        rating: string | null;
        answer: { id: string }[];
      }[];

    const questions = await get('art=frage');
    expect(questions.map((c) => c.id)).toEqual(['q1', 'q4']);
    expect(questions[0]).toMatchObject({ heading: 'Flexbox', rating: null });
    expect(questions[0].answer.map((b) => b.id)).toEqual(['a1']);
    expect((await get('art=frage&thema=grid')).map((c) => c.id)).toEqual(['q4']);
    expect((await get('art=frage&von=2026-12-14&bis=2026-12-18')).map((c) => c.id)).toEqual(['q1']);
    expect((await get('art=beides')).map((c) => c.id)).toEqual(['q1', 'm1', 'q4']);

    const rate = (id: string, rating: unknown) =>
      app.inject({ method: 'POST', url: `/api/review/${id}`, headers: h, payload: { rating } });
    expect((await rate('q1', 'unsicher')).statusCode).toBe(200);
    expect((await get('art=frage'))[0].rating).toBe('unsicher');
    expect((await rate('q1', 'super')).statusCode).toBe(400);
    expect((await rate('gibt-es-nicht', 'gewusst')).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/review?art=alles', headers: h })).statusCode).toBe(400);

    // rating a card never touches the notes themselves
    const day = (await app.inject({ method: 'GET', url: '/api/days/2026-12-14', headers: h })).json();
    expect(day.revision).toBe(1);
  });

  it('behält die Bewertung einer Karte, die eine Zeit lang Text war, und verwirft die einer gelöschten', async () => {
    const { app, h, db } = await makeApp();
    let revision = 0;
    const put = async (doc: unknown[]) => {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/days/2026-12-14',
        headers: h,
        payload: { format: DOC_FORMAT, baseRevision: revision, doc },
      });
      expect(res.statusCode).toBe(200);
      revision = res.json().revision;
    };
    const rate = async (id: string) =>
      (await app.inject({ method: 'POST', url: `/api/review/${id}`, headers: h, payload: { rating: 'gewusst' } }))
        .statusCode;
    const cards = async () =>
      (await app.inject({ method: 'GET', url: '/api/review?art=beides', headers: h }))
        .json()
        .map((c: { id: string; rating: string | null }) => [c.id, c.rating]);
    const other = callout('m2', 'merksatz', 'Zwei.');

    await put([callout('m1', 'merksatz', 'Eins.'), other, callout('m3', 'merksatz', 'Drei.')]);
    for (const id of ['m1', 'm2', 'm3']) expect(await rate(id)).toBe(200);
    await put([para('m1', 'Eins.'), other]);
    expect(await cards()).toEqual([['m2', 'gewusst']]);
    expect(await rate('m1')).toBe(404);
    // the next rating clears away what belongs to no block any more
    expect(await rate('m2')).toBe(200);
    const kept = db.prepare("SELECT value FROM settings WHERE key = 'review_ratings'").get() as { value: string };
    expect(Object.keys(JSON.parse(kept.value)).sort()).toEqual(['m1', 'm2']);
    await put([callout('m1', 'merksatz', 'Eins.'), other]);
    expect(await cards()).toEqual([
      ['m1', 'gewusst'],
      ['m2', 'gewusst'],
    ]);
  });
});
