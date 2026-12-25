// Settings shared by every device of this installation. Stored as one settings value, so they are part of
// every backup; device-only choices (width, colour scheme) stay in the browser.
import type { DatabaseSync } from 'node:sqlite';
import { getSetting, setSetting } from './db.ts';
import { HttpError } from './errors.ts';

export type Preferences = { codeLanguages: { enabled: string[]; preferred: string } };

const KEY = 'preferences';
/** 'text' is always offered by the editor, so it never has to be enabled */
const PLAIN = 'text';
const MAX_LANGUAGES = 80;
// the editor's language ids ('css', 'c++', 'objective-c'); anything else cannot come from the settings page
const LANGUAGE_ID = /^[a-z0-9][a-z0-9+#-]{0,29}$/;

export const DEFAULT_PREFERENCES: Preferences = {
  codeLanguages: { enabled: ['html', 'css', 'javascript'], preferred: 'css' },
};

export function getPreferences(db: DatabaseSync): Preferences {
  const raw = getSetting(db, KEY);
  if (!raw) return DEFAULT_PREFERENCES;
  try {
    return parsePreferences(JSON.parse(raw));
  } catch {
    // a value that no longer passes the check (older format) falls back to the defaults instead of breaking the editor
    return DEFAULT_PREFERENCES;
  }
}

/** Checks a complete preferences object from a client; throws 400 on anything unexpected. */
export function parsePreferences(body: unknown): Preferences {
  const langs = (body as { codeLanguages?: { enabled?: unknown; preferred?: unknown } } | null)?.codeLanguages;
  const { enabled, preferred } = langs ?? {};
  if (!Array.isArray(enabled) || enabled.length > MAX_LANGUAGES) throw new HttpError(400, 'Sprachen ungültig');
  if (!enabled.every((l) => typeof l === 'string' && LANGUAGE_ID.test(l))) throw new HttpError(400, 'Sprache ungültig');
  const unique = [...new Set(enabled as string[])];
  if (typeof preferred !== 'string' || (preferred !== PLAIN && !unique.includes(preferred)))
    throw new HttpError(400, 'Standardsprache muss eingeschaltet sein');
  return { codeLanguages: { enabled: unique, preferred } };
}

export function setPreferences(db: DatabaseSync, prefs: Preferences): void {
  setSetting(db, KEY, JSON.stringify(prefs));
}
