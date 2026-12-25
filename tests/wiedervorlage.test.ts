import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { migrate, openDb } from '../server/db.ts';
import { nextLessonDay } from '../shared/calendar.ts';
import { DOC_FORMAT } from '../shared/document.ts';
import { toMarkdown } from '../shared/markdown.ts';
import { callout, makeApp, para } from './helpers.ts';

describe('Nächster Unterrichtstag', () => {
  it('überspringt Wochenende und Feiertage in NRW', () => {
    expect(nextLessonDay('2026-12-15')).toBe('2026-12-16'); // Di -> Mi
    expect(nextLessonDay('2026-12-18')).toBe('2026-12-21'); // Fr -> Mo
    expect(nextLessonDay('2026-12-19')).toBe('2026-12-21'); // Sa -> Mo
    expect(nextLessonDay('2026-12-23')).toBe('2026-12-24'); // Heiligabend ist kein gesetzlicher Feiertag
    expect(nextLessonDay('2026-12-24')).toBe('2026-12-28'); // 25./26.12. Feiertage, dann Wochenende
    expect(nextLessonDay('2027-03-25')).toBe('2027-03-30'); // Karfreitag 26.3., Ostermontag 29.3.
  });
});

describe('Wiedervorlage von Fragen', () => {
  it('listet offene Fragen ab ihrem Datum, auch verpasste, bis sie geklärt sind', async () => {
    const { app, h } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-10',
      headers: h,
      payload: {
        format: DOC_FORMAT,
        baseRevision: 0,
        doc: [
          para('p1', 'clamp() verstehe ich nicht'),
          callout('q1', 'frage', 'Wie rechnet clamp()?', { wiedervorlage: '2026-12-11' }),
          callout('q2', 'frage', 'Erst später fragen', { wiedervorlage: '2099-01-05' }),
          callout('q3', 'frage', 'Ohne Wiedervorlage'),
          callout('q4', 'frage', 'Schon geklärt', { wiedervorlage: '2026-12-11', status: 'geklaert' }),
        ],
      },
    });
    const due = async () =>
      (await app.inject({ method: 'GET', url: '/api/markers?kind=frage&status=faellig', headers: h })).json();
    const first = await due();
    expect(first.items.map((i: { id: string }) => i.id)).toEqual(['q1']);
    expect(first.items[0].due).toBe('2026-12-11');

    // postpone from the list, without the editor
    const moved = await app.inject({
      method: 'PATCH',
      url: '/api/days/2026-12-10/blocks/q1',
      headers: h,
      payload: { wiedervorlage: '2099-01-02' },
    });
    expect(moved.statusCode).toBe(200);
    expect((await due()).total).toBe(0);
    const day = (await app.inject({ method: 'GET', url: '/api/days/2026-12-10', headers: h })).json();
    expect(day.doc[1].props.wiedervorlage).toBe('2099-01-02');
    expect(day.doc[1].content[0].text).toBe('Wie rechnet clamp()?');

    for (const bad of [{ wiedervorlage: '11.12.2026' }, { wiedervorlage: 5 }, {}, { status: 'egal' }]) {
      const r = await app.inject({ method: 'PATCH', url: '/api/days/2026-12-10/blocks/q1', headers: h, payload: bad });
      expect(r.statusCode, JSON.stringify(bad)).toBe(400);
    }
    const cleared = await app.inject({
      method: 'PATCH',
      url: '/api/days/2026-12-10/blocks/q3',
      headers: h,
      payload: { wiedervorlage: '' },
    });
    expect(cleared.statusCode).toBe(200);
  });

  it('macht aus einem unmöglichen Datum im Dokument „kein Datum“', async () => {
    const { app, h } = await makeApp();
    const put = await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-10',
      headers: h,
      payload: {
        format: DOC_FORMAT,
        baseRevision: 0,
        doc: [
          callout('q1', 'frage', 'Unmöglich', { wiedervorlage: '2026-02-31' }),
          callout('q2', 'frage', 'Kein Datum', { wiedervorlage: 42 }),
          callout('q3', 'frage', 'Gültig', { wiedervorlage: '2026-12-11' }),
        ],
      },
    });
    expect(put.statusCode).toBe(200);
    const day = (await app.inject({ method: 'GET', url: '/api/days/2026-12-10', headers: h })).json();
    expect(day.doc.map((b: { props: { wiedervorlage: unknown } }) => b.props.wiedervorlage)).toEqual([
      '',
      '',
      '2026-12-11',
    ]);
    const due = (await app.inject({ method: 'GET', url: '/api/markers?kind=frage&status=faellig', headers: h })).json();
    expect(due.items.map((i: { id: string }) => i.id)).toEqual(['q3']);
  });

  it('behält vor dem Verschieben aus der Liste den alten Stand als Version', async () => {
    const { app, h } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-10',
      headers: h,
      payload: {
        format: DOC_FORMAT,
        baseRevision: 0,
        doc: [callout('q1', 'frage', 'Frage', { wiedervorlage: '2026-12-11' })],
      },
    });
    await app.inject({
      method: 'PATCH',
      url: '/api/days/2026-12-10/blocks/q1',
      headers: h,
      payload: { wiedervorlage: '2026-12-14' },
    });
    const revs = (await app.inject({ method: 'GET', url: '/api/days/2026-12-10/revisions', headers: h })).json();
    expect(revs).toHaveLength(1);
    const old = (await app.inject({ method: 'GET', url: `/api/revisions/${revs[0].id}`, headers: h })).json();
    expect(old.doc[0].props.wiedervorlage).toBe('2026-12-11');
  });

  it('baut beim Update den Index mit Wiedervorlage auf, ohne Tage oder Versionen zu ändern', async () => {
    const { app, h, home } = await makeApp();
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: {
        format: DOC_FORMAT,
        baseRevision: 0,
        doc: [callout('q1', 'frage', 'Alte Frage', { wiedervorlage: '2026-12-15' })],
      },
    });
    // a second save keeps the first as a version, so the migration has versions to leave alone
    await app.inject({
      method: 'PUT',
      url: '/api/days/2026-12-14',
      headers: h,
      payload: {
        format: DOC_FORMAT,
        baseRevision: 1,
        doc: [callout('q1', 'frage', 'Neue Frage', { wiedervorlage: '2026-12-15' })],
      },
    });
    await app.close();
    // the state of 0.3: schema 1, index without the due column
    const db = openDb(join(home, 'lernpilot.db'));
    db.exec('DROP INDEX blocks_due; ALTER TABLE blocks DROP COLUMN due; PRAGMA user_version = 1');
    const before = db.prepare('SELECT date, revision, doc, meta, updated_at FROM days').all();
    const revisions = db.prepare('SELECT * FROM revisions').all();
    expect(revisions).toHaveLength(1);
    migrate(db);
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(2);
    expect(db.prepare("SELECT due FROM blocks WHERE id = 'q1'").get()).toEqual({ due: '2026-12-15' });
    expect(db.prepare('SELECT date, revision, doc, meta, updated_at FROM days').all()).toEqual(before);
    expect(db.prepare('SELECT * FROM revisions').all()).toEqual(revisions);
    db.close();
  });
});

describe('Wiedervorlage im Export', () => {
  it('nennt das Datum bei offenen Fragen, nicht bei geklärten', () => {
    const md = toMarkdown([
      callout('a', 'frage', 'Offen', { wiedervorlage: '2026-12-16' }),
      callout('b', 'frage', 'Erledigt', { wiedervorlage: '2026-12-16', status: 'geklaert' }),
    ] as never);
    expect(md).toContain('**Frage (offen, nachfragen am 16.12.2026):** Offen');
    expect(md).toContain('**Frage (geklärt):** Erledigt');
  });
});
