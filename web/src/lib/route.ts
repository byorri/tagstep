// Hash routing: '#/tag/2026-12-14?block=abc'. The German path names are part of saved links, so they stay.
import { useSyncExternalStore } from 'react';
import { localToday } from './dates.ts';

export type Route =
  | { view: 'tag'; date: string; block?: string }
  | { view: 'suche'; q?: string }
  | { view: 'themen'; tag?: string }
  | { view: 'fragen'; kind?: string }
  | { view: 'uebersicht'; date?: string }
  | { view: 'einstellungen' }
  | { view: 'wiederholen' }
  | { view: 'druck'; from: string; to: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function parseHash(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  switch (parts[0]) {
    case 'tag':
      if (parts[1] && ISO.test(parts[1])) {
        return { view: 'tag', date: parts[1], block: params.get('block') ?? undefined };
      }
      break;
    case 'suche':
      return { view: 'suche', q: params.get('q') ?? undefined };
    case 'themen':
      return { view: 'themen', tag: parts[1] };
    case 'fragen':
      return { view: 'fragen', kind: parts[1] };
    case 'uebersicht':
      return { view: 'uebersicht', date: parts[1] };
    case 'einstellungen':
      return { view: 'einstellungen' };
    case 'wiederholen':
      return { view: 'wiederholen' };
    case 'druck': {
      const [from, to = from] = parts.slice(1);
      if (ISO.test(from ?? '') && ISO.test(to) && from <= to) return { view: 'druck', from, to };
      break;
    }
  }
  return { view: 'tag', date: localToday() };
}

export const dayHref = (date: string, block?: string) =>
  `#/tag/${date}${block ? `?block=${encodeURIComponent(block)}` : ''}`;
export const weekHref = (date: string) => `#/uebersicht/${date}`;
export const printHref = (from: string, to = from) => `#/druck/${from}/${to}`;
export const topicHref = (tag: string) => `#/themen/${encodeURIComponent(tag)}`;

function subscribeHash(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useRoute(): Route {
  return parseHash(useSyncExternalStore(subscribeHash, () => location.hash));
}
