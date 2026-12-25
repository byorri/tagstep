import { notifyUnauthorized } from './lib/events.ts';
import { drafts, uploads } from './local.ts';

export class ApiError extends Error {
  status: number;
  body?: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** status 0 = no connection */
export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.json);
  }
  let res: Response;
  let text: string;
  try {
    res = await fetch(path, { ...init, body, headers, credentials: 'same-origin' });
    // the connection can also break while the answer arrives
    text = await res.text();
  } catch {
    throw new ApiError(0, 'Keine Verbindung zum Server');
  }
  const data = text
    ? (() => {
        try {
          return JSON.parse(text);
        } catch {
          return text;
        }
      })()
    : null;
  if (!res.ok) {
    if (res.status === 401) notifyUnauthorized();
    throw new ApiError(res.status, (data as { error?: string })?.error ?? res.statusText, data);
  }
  return data as T;
}

// ---------- images ----------

const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function putFile(name: string, blob: Blob, type: string): Promise<void> {
  await api('/files/' + name, { method: 'PUT', body: blob, headers: { 'Content-Type': type } });
}

/**
 * Called by the editor for pasted, dropped or picked files. The image is named by its SHA-256, kept in the
 * browser cache (so it shows immediately, also offline) and in IndexedDB until the server confirms it.
 */
export async function uploadFile(file: File): Promise<string> {
  const type = file.type || 'application/octet-stream';
  const ext = EXT[type];
  if (!ext) throw new Error('Dateityp wird nicht unterstützt: ' + (file.type || file.name));
  if (file.size > 25 * 1024 * 1024) throw new Error('Datei ist größer als 25 MB');
  if (file.size === 0) throw new Error('Die Datei ist leer');
  if (!crypto?.subtle) {
    // shortcut: without HTTPS (plain http on another device) there is no hashing API; upload directly, no offline buffer
    throw new Error('Bilder einfügen braucht die HTTPS-Adresse oder localhost.');
  }
  const buf = await file.arrayBuffer();
  const name = (await sha256Hex(buf)) + '.' + ext;
  const blob = new Blob([buf], { type });
  if ('caches' in window) {
    const c = await caches.open('lp-files');
    await c.put('/files/' + name, new Response(blob, { headers: { 'Content-Type': type } }));
  }
  await uploads.put({ name, blob, type, createdAt: Date.now() });
  void flushUploads();
  return '/files/' + name;
}

let flushing: Promise<number> | null = null;

/** Sends images that are still waiting. Returns how many are still pending. */
export function flushUploads(): Promise<number> {
  if (!flushing) {
    flushing = (async () => {
      const list = await uploads.all();
      let left = 0;
      for (const u of list) {
        try {
          await putFile(u.name, u.blob, u.type);
          await uploads.remove(u.name);
        } catch (e) {
          // a rejected file (wrong type/size) would block forever; drop it, keep everything else
          if (e instanceof ApiError && [400, 413, 415, 422].includes(e.status)) await uploads.remove(u.name);
          else left++;
        }
      }
      return left;
    })().finally(() => (flushing = null));
  }
  return flushing;
}

export async function pendingCounts(): Promise<{ uploads: number; drafts: number }> {
  const [u, d] = await Promise.all([uploads.all(), drafts.all()]);
  return { uploads: u.length, drafts: d.filter((x) => x.dirty).length };
}
