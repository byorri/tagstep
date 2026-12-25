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
});
