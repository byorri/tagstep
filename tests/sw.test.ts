import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Runs web/public/sw.js against a minimal service worker environment. The browser starts reading a
// response as soon as respondWith() resolves, while caches.open() resolves later; the fake cache
// reproduces that order with a macrotask delay.
const source = readFileSync(new URL('../web/public/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'http://lp.test';
const SHELL = /const SHELL = '([^']+)'/.exec(source)?.[1] ?? '';
const tick = () => new Promise((r) => setTimeout(r, 5));

type Entry = { body: string; status: number };

function setup(fetchImpl: (url: string) => Promise<Response>) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const stores = new Map<string, Map<string, Entry>>();
  const keyOf = (k: string | { url: string }) => (typeof k === 'string' ? new URL(k, ORIGIN).href : k.url);
  const open = async (name: string) => {
    await tick();
    const store = stores.get(name) ?? new Map<string, Entry>();
    stores.set(name, store);
    return {
      match: async (k: string | { url: string }) => {
        const hit = store.get(keyOf(k));
        return hit ? new Response(hit.body, { status: hit.status }) : undefined;
      },
      put: async (k: string | { url: string }, res: Response) => {
        store.set(keyOf(k), { body: await res.text(), status: res.status });
      },
      // like the browser: all or nothing
      addAll: async (urls: string[]) => {
        const got = await Promise.all(urls.map((u) => fetchImpl(keyOf(u))));
        if (got.some((r) => !r.ok)) throw new TypeError('addAll: request failed');
        for (const [i, r] of got.entries()) store.set(keyOf(urls[i]), { body: await r.text(), status: r.status });
      },
    };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (k: string | { url: string }) => {
      for (const s of stores.values()) {
        const hit = s.get(keyOf(k));
        if (hit) return new Response(hit.body, { status: hit.status });
      }
      return undefined;
    },
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      handlers[type] = fn;
    },
  };
  runInNewContext(source, { self, caches, fetch: (r: { url: string } | string) => fetchImpl(keyOf(r)), Response, URL });

  /** Dispatches a fetch event like the browser: the page consumes the body right away. */
  async function request(path: string, mode = 'no-cors', destination = mode === 'navigate' ? 'document' : '') {
    let responded: Promise<Response> | undefined;
    const waits: Promise<unknown>[] = [];
    handlers.fetch({
      request: { method: 'GET', url: ORIGIN + path, mode, destination },
      respondWith: (p: Promise<Response>) => {
        responded = p;
      },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    if (!responded) return { body: undefined, waits };
    const res = await responded;
    const body = await res.text();
    await Promise.all(waits);
    await tick();
    await tick();
    return { body, waits };
  }
  return { request, stores, caches };
}

describe('service worker', () => {
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  beforeEach(() => {
    rejections.length = 0;
    process.on('unhandledRejection', onRejection);
  });
  afterEach(() => {
    process.off('unhandledRejection', onRejection);
  });

  it('caches a navigation the page has already read, without a clone error', async () => {
    const sw = setup(async () => new Response('<html>v2</html>'));
    const { body } = await sw.request('/', 'navigate');
    expect(body).toBe('<html>v2</html>');
    expect(sw.stores.get(SHELL)?.get(`${ORIGIN}/`)?.body).toBe('<html>v2</html>');
    expect(rejections).toEqual([]);
  });

  it("starts offline with this version's shell, never with an older one left behind", async () => {
    let online = true;
    const sw = setup(async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return new Response('<html>neu</html>');
    });
    // the previous worker answered one more request after the new one had deleted its cache
    sw.stores.set('lp-shell-v3', new Map([[`${ORIGIN}/`, { body: '<html>alt</html>', status: 200 }]]));
    await sw.request('/', 'navigate');
    expect([...sw.stores.keys()]).not.toContain('lp-shell-v3');
    sw.stores.set('lp-shell-v3', new Map([[`${ORIGIN}/`, { body: '<html>alt</html>', status: 200 }]]));
    online = false;
    const { body } = await sw.request('/', 'navigate');
    expect(body).toBe('<html>neu</html>');
    expect(rejections).toEqual([]);
  });

  it('stores a navigation to any app path under "/" and serves it offline', async () => {
    let online = true;
    const sw = setup(async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return new Response('<html>app</html>');
    });
    await sw.request('/irgendwo', 'navigate');
    online = false;
    const { body } = await sw.request('/', 'navigate');
    expect(body).toBe('<html>app</html>');
    expect(rejections).toEqual([]);
  });

  it('never stores the page of a frame as the app page (0.6)', async () => {
    let online = true;
    const sw = setup(async (url) => {
      if (!online) throw new TypeError('Failed to fetch');
      return new Response(url.endsWith('/rahmen.html') ? '<html>rahmen</html>' : '<html>app</html>');
    });
    await sw.request('/', 'navigate');
    const frame = await sw.request('/rahmen.html', 'navigate', 'iframe');
    expect(frame.body).toBeUndefined(); // left to the browser
    expect(sw.stores.get(SHELL)?.get(`${ORIGIN}/`)?.body).toBe('<html>app</html>');
    online = false;
    expect((await sw.request('/', 'navigate')).body).toBe('<html>app</html>');
    expect(rejections).toEqual([]);
  });

  it('never stores the sandbox page as the app page, even when it is opened directly (0.6)', async () => {
    let online = true;
    const sw = setup(async (url) => {
      if (!online) throw new TypeError('Failed to fetch');
      const path = decodeURIComponent(new URL(url).pathname).toLowerCase();
      return new Response(path === '/sandbox.html' ? '<html>sandbox</html>' : '<html>app</html>');
    });
    await sw.request('/', 'navigate');
    for (const spelled of ['/sandbox.html?v=abc', '/%73andbox.html', '/sandbox%2ehtml', '/SANDBOX.HTML'])
      await sw.request(spelled, 'navigate');
    online = false;
    expect((await sw.request('/', 'navigate')).body).toBe('<html>app</html>');
    expect(rejections).toEqual([]);
  });

  it('never stores a licence text opened from the settings as the app page (0.7.0-beta.4)', async () => {
    let online = true;
    const sw = setup(async (url) => {
      if (!online) throw new TypeError('Failed to fetch');
      return new Response(url.endsWith('.txt') ? 'Lizenztext' : '<html>app</html>');
    });
    await sw.request('/', 'navigate');
    await sw.request('/lizenzen.txt', 'navigate');
    online = false;
    expect((await sw.request('/', 'navigate')).body).toBe('<html>app</html>');
  });

  it('fills its cache again when the 0.5 worker deleted it during the update (0.6)', async () => {
    // the installed 0.5 worker drops every shell cache but its own on each navigation it still answers
    const page = '<html><script src="/assets/index-neu.js"></script></html>';
    const sw = setup(async (url) => new Response(url.endsWith('/') ? page : `body of ${new URL(url).pathname}`));
    sw.stores.set(SHELL, new Map([[`${ORIGIN}/`, { body: page, status: 200 }]]));
    await sw.request('/', 'navigate');
    const keys = [...(sw.stores.get(SHELL)?.keys() ?? [])].map((k) => new URL(k).pathname).sort();
    expect(keys).toEqual(['/', '/assets/index-neu.js', '/icon-192.png', '/lp-shell-complete', '/manifest.webmanifest']);
    expect(rejections).toEqual([]);
  });

  it('drops only older shell caches, never a newer one (the next update)', async () => {
    const sw = setup(async () => new Response('<html>app</html>'));
    const old = new Map([[`${ORIGIN}/`, { body: 'alt', status: 200 }]]);
    sw.stores.set('lp-shell-v5', old);
    sw.stores.set('lp-shell-v99', new Map(old));
    await sw.request('/', 'navigate');
    expect([...sw.stores.keys()].sort()).toEqual([SHELL, 'lp-shell-v99'].sort());
    expect(rejections).toEqual([]);
  });

  it('keeps assets and images cache-first and the copies complete', async () => {
    let calls = 0;
    const sw = setup(async (url) => {
      calls++;
      return new Response(`body of ${new URL(url).pathname}`);
    });
    for (const path of ['/assets/index-abc.js', '/files/' + 'a'.repeat(64) + '.png']) {
      expect((await sw.request(path)).body).toBe(`body of ${path}`);
      expect((await sw.request(path)).body).toBe(`body of ${path}`);
    }
    expect(calls).toBe(2);
    expect(rejections).toEqual([]);
  });

  it('answers an uncached asset or image offline with a network error, not a rejected promise', async () => {
    // a rejected respondWith() shows up as "Uncaught (in promise) TypeError: Failed to fetch" in the console
    const sw = setup(async () => {
      throw new TypeError('Failed to fetch');
    });
    for (const path of ['/assets/atkinson-600.woff2', '/files/' + 'b'.repeat(64) + '.png']) {
      await expect(sw.request(path)).resolves.toMatchObject({ body: '' });
    }
    expect(rejections).toEqual([]);
  });

  it('does not cache failed responses or API calls', async () => {
    const sw = setup(async () => new Response('nope', { status: 503 }));
    await sw.request('/', 'navigate');
    expect(sw.stores.get(SHELL)?.size ?? 0).toBe(0);
    const api = await sw.request('/api/days/2026-12-15');
    expect(api.body).toBeUndefined();
  });
});
