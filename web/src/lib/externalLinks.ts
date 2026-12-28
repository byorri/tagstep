import { api } from '../api.ts';

// The window of the Windows app is always Edge, so links to other sites would open in Edge as well, whatever browser
// is chosen in Windows. There the server hands the address to the starter, which asks Windows (ADR 0020). In a browser
// tab, on other devices and in the other installations the browser opens links itself, as always.

let throughWindows = false;
/** From /api/session: the server is the Windows app on this very PC. */
export const setOpensLinks = (on: boolean): void => {
  throughWindows = on;
};

/** The address if it belongs to another site; mail, files and the app's own pages stay with the browser. */
function otherSite(href: string): string | null {
  const url = URL.parse(href, location.href);
  return url && /^https?:$/.test(url.protocol) && url.origin !== location.origin ? url.href : null;
}

export function openLinksInDefaultBrowser(): void {
  const openHere = window.open.bind(window);
  const handOver = (href: string): boolean => {
    const url = throughWindows && !matchMedia('(display-mode: browser)').matches ? otherSite(href) : null;
    if (!url) return false;
    // better in Edge than not at all
    api('/api/links/open', { method: 'POST', json: { url } }).catch(() => openHere(url, '_blank', 'noreferrer'));
    return true;
  };

  // the editor and its link toolbar open links this way
  window.open = (url, target, features) =>
    url !== undefined && handOver(String(url)) ? null : openHere(url, target, features);

  const onClick = (e: MouseEvent) => {
    const link = e.target instanceof Element ? e.target.closest('a') : null;
    // left or middle button; a link in the editor is text to the browser, a click on it is the editor's business
    if (!link || e.button > 1 || e.defaultPrevented || link.isContentEditable) return;
    if (handOver(link.href)) e.preventDefault();
  };
  window.addEventListener('click', onClick);
  window.addEventListener('auxclick', onClick);
}
