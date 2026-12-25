/**
 * Loads the page for runs once in a hidden frame, so "Ausführen" also works offline later. The browser keeps the
 * page of a frame in a cache of its own: a fetch() of the same address does not fill it, and the service worker
 * never sees that frame (sw.js). Without code the page only says "ready"; nobody answers, it is removed on load.
 */
export function warmSandbox(): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts allow-forms');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.hidden = true;
  // also fires for the browser's error page when offline
  frame.addEventListener('load', () => frame.remove(), { once: true });
  frame.src = __SANDBOX_URL__;
  document.body.append(frame);
}
