import type { ConvertRequest } from '../editor/convert.ts';

// App-wide signals, sent as window events so that unrelated parts (sidebar, week view, login) can react.

/** A day was saved: lists of days and weeks reload their summaries. */
export const SAVED_EVENT = 'lp-saved';
/** The server answered 401: show the login. */
export const UNAUTHORIZED_EVENT = 'lp-unauthorized';

export const notifySaved = () => window.dispatchEvent(new Event(SAVED_EVENT));
export const notifyUnauthorized = () => window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));

/** Open the playground for the section of a block (code block or live preview); DayEditor listens. */
export const PLAYGROUND_EVENT = 'lp-playground';
export const openPlayground = (blockId: string) =>
  window.dispatchEvent(new CustomEvent<string>(PLAYGROUND_EVENT, { detail: blockId }));

/** "Umwandeln" would lose something: DayEditor names it and asks before anything changes. */
export const CONVERT_ASK_EVENT = 'lp-convert-ask';
export const askConvert = (request: ConvertRequest) =>
  window.dispatchEvent(new CustomEvent<ConvertRequest>(CONVERT_ASK_EVENT, { detail: request }));
