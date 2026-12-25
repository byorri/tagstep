// Which languages the code block offers. BlockNote builds its language picker from `supportedLanguages`
// every time a code block is drawn, and reads that object anew each time. So one mutable object holds the
// languages switched on in the settings, plus each language a drawn block already uses: a block keeps and
// shows its language after it was switched off. Syntax highlighting does not depend on this list.
import { codeBlockOptions } from '@blocknote/code-block';

type Language = { name: string; aliases?: string[] };
export type CodeLanguages = { enabled: string[]; preferred: string };

export const ALL_LANGUAGES: Record<string, Language> = codeBlockOptions.supportedLanguages ?? {};
export const PLAIN = 'text';
export const DEFAULT_LANGUAGES: CodeLanguages = { enabled: ['html', 'css', 'javascript'], preferred: 'css' };
const CACHE_KEY = 'lp-sprachen';

const offered: Record<string, Language> = {};
/** Passed to createCodeBlockSpec; `supportedLanguages` and `defaultLanguage` change with the settings. */
export const codeBlockLanguageOptions = { ...codeBlockOptions, supportedLanguages: offered, defaultLanguage: 'css' };

let current = DEFAULT_LANGUAGES;
const listeners = new Set<() => void>();

/** For useSyncExternalStore: the settings page follows changes, also the server's answer at start. */
export function subscribeLanguages(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function preferredLanguage(): string {
  return current.preferred;
}

export function currentLanguages(): CodeLanguages {
  return current;
}

export function applyCodeLanguages(next: CodeLanguages): void {
  current = next;
  for (const key of Object.keys(offered)) delete offered[key];
  // in the order of the full list (alphabetical), whatever order the settings hold
  for (const key of Object.keys(ALL_LANGUAGES)) if (next.enabled.includes(key)) offered[key] = ALL_LANGUAGES[key];
  offered[PLAIN] = { ...ALL_LANGUAGES[PLAIN], name: 'Klartext' };
  codeBlockLanguageOptions.defaultLanguage = next.preferred;
  localStorage.setItem(CACHE_KEY, JSON.stringify(next));
  for (const listener of listeners) listener();
}

/** Makes a block's language appear in the picker, also when it is switched off in the settings. */
export function offerLanguage(language: string): void {
  if (!offered[language] && ALL_LANGUAGES[language]) offered[language] = ALL_LANGUAGES[language];
}

// the last known choice, so the editor offers the right list also when it opens offline
function loadCached(): CodeLanguages {
  try {
    const stored = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as CodeLanguages | null;
    if (stored && Array.isArray(stored.enabled) && typeof stored.preferred === 'string') return stored;
  } catch {
    // a damaged cache entry only means the defaults until the server answers
  }
  return DEFAULT_LANGUAGES;
}
applyCodeLanguages(loadCached());
