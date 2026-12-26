import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DOC_FORMAT } from '../shared/document.ts';
import type { SyncState } from '../web/src/sync.ts';
import { saveLabel } from '../web/src/views/day/SaveStatus.tsx';
import { makeApp, para } from './helpers.ts';

// The browser's side of saving (web/src/sync.ts) against the real server: when may a conflict copy appear, and is the
// newest text in the day? IndexedDB is a map that all windows of the browser share, as in the browser.
type Draft = { date: string; doc: unknown[]; dirty: boolean };
const store = vi.hoisted(() => new Map<string, unknown>());
/** the browser's storage takes nothing (full or blocked) */
const full = vi.hoisted(() => ({ now: false, blocked: false }));
vi.mock('../web/src/local.ts', () => {
  const tick = () => new Promise((r) => setTimeout(r, 1));
  const later =
    <A extends unknown[], T>(fn: (...args: A) => T) =>
    (...args: A) =>
      tick().then(() => fn(...args));
  return {
    drafts: {
      get: later((date: string) => structuredClone(store.get(date))),
      put: later((d: { date: string }) => {
        if (full.now) throw new Error('QuotaExceededError');
        store.set(d.date, structuredClone(d));
      }),
      remove: later((date: string) => void store.delete(date)),
      all: later(() => [...store.values()].map((d) => structuredClone(d))),
    },
    uploads: {
      all: async () => {
        if (full.blocked) throw new Error('InvalidStateError');
        return [];
      },
      put: async () => {},
      remove: async () => {},
    },
  };
});

const A = '2026-12-14';
const B = '2026-12-15';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const textOf = (doc: unknown) => /"text":"([^"]*)"/.exec(JSON.stringify(doc))?.[1];
const draftOf = (date: string) => store.get(date) as Draft | undefined;

/** pages a test left open: they would go on sending, and hold their day, in the next test */
let pages: { dispose(): void }[] = [];

/** Another window of the same browser: its own code, the same drafts and the same locks. */
async function openWindow() {
  vi.resetModules();
  const { DaySync, openDays, syncOtherDrafts } = await import('../web/src/sync.ts');
  const open = async (date: string) => {
    const shown: string[] = [];
    const day = new DaySync(
      date,
      () => {},
      (doc) => shown.push(textOf(doc) ?? ''),
    );
    pages.push(day);
    const loaded = await day.load();
    return { day, shown, loaded: textOf(loaded.doc), type: (text: string) => day.change([para('p', text)], {}) };
  };
  return { open, syncOtherDrafts, DaySync, openDays };
}

let server: Awaited<ReturnType<typeof makeApp>>;
/** set by a test: runs before a request reaches the server */
let before: (method: string, path: string) => unknown;

beforeEach(async () => {
  store.clear();
  full.now = false;
  full.blocked = false;
  before = () => {};
  server = await makeApp();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    await before(method, path);
    const r = await server.app.inject({
      method: method as 'GET',
      url: path,
      headers: { ...server.h, ...Object.fromEntries(new Headers(init.headers)) },
      payload: init.body as string,
    });
    return new Response(r.body, { status: r.statusCode });
  });
});

afterEach(async () => {
  before = () => {};
  for (const page of pages) page.dispose();
  pages = [];
  await wait(50);
});

const get = async (path: string) => (await server.app.inject({ method: 'GET', url: path, headers: server.h })).json();
const saved = async (date: string) => textOf((await get(`/api/days/${date}`)).doc);
async function copies(date: string): Promise<string[]> {
  const list = (await get(`/api/days/${date}/revisions`)) as { id: number; kind: string }[];
  const kept = list.filter((r) => r.kind === 'konflikt');
  return Promise.all(kept.map(async (r) => textOf((await get(`/api/revisions/${r.id}`)).doc) ?? ''));
}

describe('Tageswechsel direkt nach dem Tippen', () => {
  it('der verlassene Tag wird einmal gesendet: keine Konfliktkopie, neuester Text im Tag', async () => {
    const w = await openWindow();
    const a = await w.open(A);
    a.type('eins');
    await wait(300); // the draft is written, the save is not due yet
    a.type('zwei');
    a.day.dispose();
    await w.syncOtherDrafts(B); // App.tsx: runs with every change of day
    await wait(50);
    expect(await copies(A)).toEqual([]);
    expect(await saved(A)).toBe('zwei');
    expect(draftOf(A)?.dirty).toBe(false);
  });

  it('auch wenn gerade noch ein älterer Stand unterwegs ist', async () => {
    const w = await openWindow();
    const a = await w.open(A);
    before = (method) => (method === 'PUT' ? wait(40) : undefined);
    a.type('eins');
    void a.day.flush();
    await wait(20);
    a.type('zwei');
    a.day.dispose();
    await w.syncOtherDrafts(B);
    await wait(100);
    expect(await copies(A)).toEqual([]);
    expect(await saved(A)).toBe('zwei');
  });

  it('sofort zurück: der Tag öffnet mit dem neuesten Text, ohne Konflikt', async () => {
    const w = await openWindow();
    const a = await w.open(A);
    before = (method) => (method === 'PUT' ? wait(40) : undefined);
    a.type('eins');
    a.day.dispose();
    void w.syncOtherDrafts(B);
    const again = await w.open(A);
    await wait(400);
    expect(again.loaded).toBe('eins');
    expect(again.day.state.notice).toBeNull();
    expect(await copies(A)).toEqual([]);
    again.type('zwei');
    await again.day.flush();
    expect(await saved(A)).toBe('zwei');
    expect(await copies(A)).toEqual([]);
  });

  it('Blättern über einen Tag mit ungesendetem Entwurf sendet ihn genau einmal', async () => {
    store.set(A, {
      date: A,
      baseRevision: 0,
      doc: [para('p', 'offline')],
      meta: {},
      dirty: true,
      changedAt: 1,
      format: DOC_FORMAT,
    });
    const w = await openWindow();
    const day = new w.DaySync(
      A,
      () => {},
      () => {},
    );
    void day.load();
    day.dispose();
    await w.syncOtherDrafts(B);
    await wait(400);
    expect(await copies(A)).toEqual([]);
    expect(await saved(A)).toBe('offline');
  });

  it('kommt der letzte Stand nicht an, bleibt er auf dem Gerät und wird später gesendet', async () => {
    const w = await openWindow();
    const a = await w.open(A);
    before = () => {
      throw new TypeError('Failed to fetch');
    };
    a.type('eins');
    a.day.dispose();
    await w.syncOtherDrafts(B);
    expect(draftOf(A)).toMatchObject({ dirty: true });
    before = () => {};
    await w.syncOtherDrafts(B);
    expect(await saved(A)).toBe('eins');
    expect(await copies(A)).toEqual([]);
    expect(draftOf(A)?.dirty).toBe(false);
  });

  it('eine hängende Verbindung sperrt den Tag nicht: nach kurzer Wartezeit öffnet er mit dem Entwurf', async () => {
    const w = await openWindow();
    const a = await w.open(A);
    let connected = () => {};
    const hanging = new Promise<void>((r) => {
      connected = r;
    });
    before = (method) => (method === 'PUT' ? hanging : undefined);
    a.type('eins');
    a.day.dispose();
    const again = await w.open(A);
    expect(again.loaded).toBe('eins');
    connected();
    await wait(400);
    expect(await saved(A)).toBe('eins');
  }, 15_000);
});

describe('zwei Fenster im selben Browser', () => {
  it('das zweite Fenster sendet nicht, was im ersten gerade geschrieben wird', async () => {
    const first = await openWindow();
    const second = await openWindow();
    const a = await first.open(A);
    await second.open(B);
    a.type('eins');
    await wait(300);
    await second.syncOtherDrafts(B);
    a.type('eins zwei');
    await a.day.flush();
    expect(a.shown).toEqual([]); // the text being written was not replaced
    expect(await copies(A)).toEqual([]);
    expect(await saved(A)).toBe('eins zwei');
  });

  it('nach dem Verlassen sendet es den Rest wieder mit', async () => {
    const first = await openWindow();
    const second = await openWindow();
    const a = await first.open(A);
    before = () => {
      throw new TypeError('Failed to fetch');
    };
    a.type('eins');
    a.day.dispose();
    await wait(50);
    before = () => {};
    await second.syncOtherDrafts(B);
    expect(await saved(A)).toBe('eins');
  });
});

describe('der Schutz bleibt: ein echter Konflikt wird immer als Kopie aufbewahrt', () => {
  const otherDevice = (text: string, baseRevision = 0) =>
    server.app.inject({
      method: 'PUT',
      url: `/api/days/${A}`,
      headers: server.h,
      payload: { format: DOC_FORMAT, baseRevision, doc: [para('p', text)] },
    });

  it('beim Tageswechsel', async () => {
    const w = await openWindow();
    const a = await w.open(A);
    a.type('hier');
    await otherDevice('dort');
    a.day.dispose();
    await w.syncOtherDrafts(B);
    await wait(50);
    expect(await saved(A)).toBe('dort');
    expect(await copies(A)).toEqual(['hier']);
  });

  it('beim Nachreichen im Hintergrund', async () => {
    store.set(A, {
      date: A,
      baseRevision: 0,
      doc: [para('p', 'hier')],
      meta: {},
      dirty: true,
      changedAt: 1,
      format: DOC_FORMAT,
    });
    await otherDevice('dort');
    const w = await openWindow();
    await w.syncOtherDrafts(B);
    expect(await saved(A)).toBe('dort');
    expect(await copies(A)).toEqual(['hier']);
  });

  it('beim Öffnen mit einem älteren Entwurf', async () => {
    store.set(A, {
      date: A,
      baseRevision: 0,
      doc: [para('p', 'hier')],
      meta: {},
      dirty: true,
      changedAt: 1,
      format: DOC_FORMAT,
    });
    await otherDevice('dort');
    const w = await openWindow();
    const a = await w.open(A);
    expect(a.loaded).toBe('dort');
    expect(a.day.state.notice?.kind).toBe('konflikt');
    expect(await copies(A)).toEqual(['hier']);
  });
});

describe('Was der Server hat und was nur dieses Gerät', () => {
  const noServer = () => {
    throw new TypeError('Failed to fetch');
  };

  it('weiß nach jedem Speichern und nach einem Ausfall, welcher Stand auf dem Server liegt', async () => {
    const w = await openWindow();
    const { day, type } = await w.open(A);
    expect(day.savedDoc).toEqual([]);
    type('eins');
    await day.flush();
    expect(textOf(day.savedDoc)).toBe('eins');
    before = noServer;
    type('zwei');
    await day.flush();
    expect([textOf(day.savedDoc), textOf(day.doc), day.dirty, day.atRisk]).toEqual(['eins', 'zwei', true, false]);
    day.dispose();
    await wait(50);
    // opened again without a connection: a waiting change hides what the server last had
    expect((await w.open(A)).day.savedDoc).toBeNull();
  });

  it('Browser-Speicher voll und kein Server: der Text überlebt das Verlassen des Tages', async () => {
    const w = await openWindow();
    const first = await w.open(A);
    full.now = true;
    before = noServer;
    first.type('nur im Fenster');
    await first.day.flush();
    expect(first.day.atRisk).toBe(true);
    first.day.dispose();
    await wait(50);
    expect([...w.openDays].map((d) => textOf(d.doc))).toEqual(['nur im Fenster']);

    const again = await w.open(A);
    expect(again.loaded).toBe('nur im Fenster');
    expect(saveLabel(again.day.state)).toBe('Offline, nicht gespeichert');
    expect(again.day.state.notice?.text).toBe(
      'Keine Verbindung: du siehst deinen Text aus diesem Fenster. Änderungen werden nachgereicht.',
    );
    expect(again.day.dirty).toBe(true);
    before = () => {};
    await again.day.flush();
    expect(textOf((await server.app.inject({ url: `/api/days/${A}`, headers: server.h })).json().doc)).toBe(
      'nur im Fenster',
    );
    again.day.dispose();
    await wait(50);
    expect(w.openDays.size).toBe(0);
  });

  it('„lokal gespeichert“ steht nur da, wenn der Text wirklich auf dem Gerät ist', async () => {
    const w = await openWindow();
    const { day, type } = await w.open(A);
    const seen: string[] = [];
    // every state the page is told about, with what the browser really holds at that moment
    (day as unknown as { onState(s: SyncState): void }).onState = (s) => {
      const label = saveLabel(s);
      seen.push(label);
      if (/lokal gespeichert/.test(label)) expect(textOf(draftOf(A)?.doc)).toBe(textOf(day.doc));
    };
    before = noServer;
    type('eins');
    await day.flush();
    expect(saveLabel(day.state)).toBe('Offline, lokal gespeichert');
    type('zwei');
    expect(saveLabel(day.state)).toBe('Offline, speichert …');
    await day.flush();
    expect(saveLabel(day.state)).toBe('Offline, lokal gespeichert');

    full.now = true;
    type('drei');
    await day.flush();
    expect(saveLabel(day.state)).toBe('Offline, nicht gespeichert');
    type('vier');
    expect(saveLabel(day.state)).toBe('Offline, nicht gespeichert');
    expect(day.atRisk).toBe(true);

    full.now = false;
    type('fünf');
    await day.flush();
    expect(saveLabel(day.state)).toBe('Offline, lokal gespeichert');
    expect(day.atRisk).toBe(false);
    before = () => {};
    await day.flush();
    expect(saveLabel(day.state)).toMatch(/^Gespeichert \d\d:\d\d$/);
    expect(seen).toContain('Offline, nicht gespeichert');
  });

  it('Abgemeldet und Fehler: nur „ja“ verspricht etwas', () => {
    const label = (onDevice: SyncState['onDevice'], unsent = true) =>
      saveLabel({ status: 'abgemeldet', savedAt: null, notice: null, onDevice, unsent });
    expect((['ja', 'folgt', 'abgelehnt', 'leer'] as const).map((d) => label(d))).toEqual([
      'Abgemeldet, lokal gespeichert',
      'Abgemeldet, speichert …',
      'Abgemeldet, nicht gespeichert',
      'Abgemeldet',
    ]);
    expect(label('ja', false)).toBe('Abgemeldet, alles gespeichert');
  });

  it('Browser-Speicher gesperrt, Server da: der Text kommt trotzdem auf den Server', async () => {
    const w = await openWindow();
    const { day, type } = await w.open(A);
    full.now = true;
    full.blocked = true;
    type('trotzdem');
    await day.flush();
    expect(textOf((await server.app.inject({ url: `/api/days/${A}`, headers: server.h })).json().doc)).toBe('trotzdem');
    expect([day.dirty, day.atRisk]).toEqual([false, false]);
    expect(saveLabel(day.state)).toMatch(/^Gespeichert/);
  });

  it('„Offline“ richtet sich nach dem eigenen Server, nicht nach dem Browser', async () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    const w = await openWindow();
    const { day, type } = await w.open(A);
    type('eins');
    await day.flush();
    expect(saveLabel(day.state)).toMatch(/^Gespeichert/);
    before = noServer;
    await day.poll();
    expect(saveLabel(day.state)).toBe('Offline, alles gespeichert');
    before = () => {};
    await day.poll();
    expect(saveLabel(day.state)).toMatch(/^Gespeichert/);
  });

  it('Ohne Server geöffnet: was nicht auf dem Gerät liegt, gilt nicht als gespeichert', async () => {
    const w = await openWindow();
    before = noServer;
    const { day, type } = await w.open(B);
    expect(saveLabel(day.state)).toBe('Offline');
    type('neu');
    await day.flush();
    expect(saveLabel(day.state)).toBe('Offline, lokal gespeichert');
    before = () => {};
  });
});
