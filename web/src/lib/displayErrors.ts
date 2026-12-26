// Errors of the user interface for the bug report, kept in this browser. The server notes its own (server/errorLog.ts).
import { addNoted, isErrorKind, readNoted } from '../../../shared/notedErrors.ts';

const KEY = 'lp-anzeigefehler';

/** File, line and column in the program's own scripts. The message is cut out first, it stands in the stack too. */
function placeOf(err: Error): string | undefined {
  const stack = String(err.stack ?? '').replace(err.message, '');
  const at = stack.indexOf(`${location.origin}/`);
  return at < 0
    ? undefined
    : /^(?:assets|src)\/([\w./-]+\.(?:js|tsx?))(?:\?[^:]*)?(:\d+:\d+)/
        .exec(stack.slice(at + location.origin.length + 1))
        ?.slice(1)
        .join('');
}

export function displayErrors() {
  try {
    return readNoted(localStorage.getItem(KEY));
  } catch {
    return []; // storage blocked
  }
}

export function noteDisplayError(err: unknown): void {
  if (!(err instanceof Error)) return;
  const place = placeOf(err);
  const entry = { area: 'Anzeige' as const, kind: isErrorKind(err.name) ? err.name : 'Error', ...(place && { place }) };
  try {
    localStorage.setItem(KEY, JSON.stringify(addNoted(displayErrors(), entry)));
  } catch {
    // storage full or blocked: one error must not cause the next
  }
}
