// The browser runs all sandboxed frames of this app, in every tab, in one process. A script that hangs blocks it, and
// the browser ends it only when no frame uses it any more (ADR 0014, measured in Edge and Chrome). So after a hang
// every frame is taken out, in the other tabs too, until a new one answers again. The frames keep their sandbox.
import { useSyncExternalStore } from 'react';

export const RUN_SANDBOX = 'allow-scripts allow-forms';
// the first look comes soon, most processes end at once; later ones leave it time without any frame
const FIRST_PAUSE_MS = 300;
const PAUSE_MS = 1500;
const PROBE_MS = 1000;
const TRIES = 10;
const OTHER_TAB_MS = TRIES * (PAUSE_MS + PROBE_MS) + 5000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('lp-sandbox');
const listeners = new Set<() => void>();
const probes = new Set<HTMLIFrameElement>();
let clearing = false;
// the newest clearing counts, whichever tab began it: two tabs that try in turns would keep the process alive
let turn = 0;

function set(next: boolean) {
  clearing = next;
  if (next) for (const f of probes) closeFrame(f);
  for (const l of listeners) l();
}

channel?.addEventListener('message', (e) => {
  const mine = ++turn;
  set(e.data === 'clear');
  // the other tab may be closed before it is done
  if (clearing) setTimeout(() => mine === turn && set(false), OTHER_TAB_MS);
});

export const isClearing = () => clearing;
export function onClearing(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}
/** True while no sandboxed frame may be on the page. */
export const useClearing = () => useSyncExternalStore(onClearing, isClearing, isClearing);

/** Whether the frame shows a page (also the browser's own error page). Its process answered then. */
export const isLoaded = (frame: HTMLIFrameElement) => frame.dataset.loaded === '1';
export function markLoaded(frame: HTMLIFrameElement): void {
  frame.dataset.loaded = '1';
}

const hide = (frame: HTMLIFrameElement) => {
  frame.hidden = true;
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
};

/** A sandboxed frame. Not made by React: it has to stay a moment longer than the page shows it (closeFrame). */
export function openFrame(
  parent: Element,
  sandbox: string,
  page: { src: string } | { srcdoc: string },
): HTMLIFrameElement {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', sandbox);
  frame.referrerPolicy = 'no-referrer';
  frame.addEventListener('load', () => markLoaded(frame));
  // before it is on the page: an empty frame counts as loaded
  Object.assign(frame, page);
  parent.append(frame);
  return frame;
}

/**
 * Takes a frame out by way of an empty page. Removed at once, a loaded one keeps its process alive for 10 s more; one
 * that never loaded waits for a busy process and would keep that alive, so it goes at once.
 */
export function closeFrame(frame: HTMLIFrameElement): void {
  const body = document.body as HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void };
  // moved any other way it would load again
  if (!isLoaded(frame) || !body.moveBefore || !frame.isConnected) {
    frame.remove();
    return;
  }
  body.moveBefore(frame, null);
  hide(frame);
  const done = () => frame.remove();
  frame.addEventListener('load', done, { once: true });
  setTimeout(done, 1000);
  frame.removeAttribute('srcdoc');
  frame.src = 'about:blank';
}

/** Loads the page for runs once in a hidden frame; false when the process does not answer in time. */
function probe(ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const frame = openFrame(document.body, RUN_SANDBOX, { src: __SANDBOX_URL__ });
    hide(frame);
    probes.add(frame);
    const done = () => {
      if (!probes.delete(frame)) return;
      const answered = isLoaded(frame);
      closeFrame(frame);
      resolve(answered);
    };
    // also fires for the browser's error page when offline
    frame.addEventListener('load', done, { once: true });
    setTimeout(done, ms);
  });
}

/** Takes every sandboxed frame out until the hung process has ended. */
export async function clearSandbox(): Promise<void> {
  const mine = ++turn;
  channel?.postMessage('clear');
  set(true);
  for (let i = 0; i < TRIES; i++) {
    await sleep(i ? PAUSE_MS : FIRST_PAUSE_MS);
    if (mine !== turn) return;
    if (await probe(PROBE_MS)) break;
  }
  if (mine !== turn) return;
  channel?.postMessage('done');
  set(false);
}

/** After a run: a new frame that gets no answer means its script still blocks the process. */
export async function endHung(): Promise<void> {
  if (!clearing && !(await probe(PROBE_MS)) && !clearing) await clearSandbox();
}

/**
 * "Ausführen" also works offline later: the browser keeps the page of a frame in a cache of its own. A fetch() of the
 * same address does not fill it, and the service worker never sees that frame (sw.js).
 */
export function warmSandbox(): void {
  if (!clearing) void probe(15_000);
}
