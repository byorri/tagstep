// The first script of a preview with JavaScript (ADR 0006). It runs inside the sandboxed frame, before the user's
// code: it passes console output and errors to the app as text, stops endless loops, keeps a heartbeat, takes away
// WebRTC and nested frames, and says why a blocked request did nothing. It is turned into source text with
// toString(), so it uses nothing outside.

/** What the frame sends to the app; the app checks every field before it shows anything. */
export type FrameMessage =
  | { lp: 1; kind: 'ready'; guarded: boolean }
  | { lp: 1; kind: 'beat' | 'idle' }
  | { lp: 1; kind: 'log'; level: 'log' | 'info' | 'warn' | 'error'; text: string; file?: string; line?: number };

export const LOOP_LIMIT_MS = 1000;

export const MAX_MESSAGES = 300;

function shim(guardName: string, loopLimit: number, maxMessages: number) {
  const parent = window.parent;
  let sent = 0;
  const send = (level: string, text: string, file?: string, line?: number) => {
    if (sent > maxMessages) return;
    sent++;
    const over = sent > maxMessages;
    parent.postMessage(
      over
        ? { lp: 1, kind: 'log', level: 'warn', text: `Weitere Ausgaben unterdrückt (mehr als ${maxMessages})` }
        : { lp: 1, kind: 'log', level, text: text.slice(0, 2000), file, line },
      '*',
    );
  };

  const show = (v: unknown, depth: number, seen: Set<unknown>): string => {
    if (typeof v === 'string') return depth ? JSON.stringify(v) : v;
    if (typeof v === 'function') return `ƒ ${v.name || 'anonym'}()`;
    if (typeof v === 'symbol' || typeof v === 'bigint') return String(v) + (typeof v === 'bigint' ? 'n' : '');
    if (v === null || typeof v !== 'object') return String(v);
    if (seen.has(v)) return '[Zirkulär]';
    if (v instanceof Error) return `${v.name}: ${v.message}`;
    if (v instanceof Element) {
      const id = v.id ? `#${v.id}` : '';
      const cls = v.classList.length ? `.${[...v.classList].join('.')}` : '';
      return `<${v.tagName.toLowerCase()}${id}${cls}>`;
    }
    if (depth >= 3) return Array.isArray(v) ? '[…]' : '{…}';
    seen.add(v);
    let out: string;
    if (Array.isArray(v)) {
      const items = v.slice(0, 50).map((x) => show(x, depth + 1, seen));
      out = `[${items.join(', ')}${v.length > 50 ? `, … ${v.length - 50} weitere` : ''}]`;
    } else if (v instanceof Map || v instanceof Set) {
      const items = [...v].slice(0, 30).map((x) => show(x, depth + 1, seen));
      out = `${v instanceof Map ? 'Map' : 'Set'}(${v.size}) {${items.join(', ')}}`;
    } else {
      const keys = Object.keys(v).slice(0, 30);
      const name = v.constructor && v.constructor !== Object ? `${v.constructor.name} ` : '';
      out = `${name}{${keys.map((k) => `${k}: ${show((v as Record<string, unknown>)[k], depth + 1, seen)}`).join(', ')}}`;
    }
    seen.delete(v);
    return out;
  };

  // where in the user's code: the first stack frame in one of the scripts (named by sourceURL)
  const where = (stack: string | undefined) => {
    const m = /(script(?:-\d+)?\.js):(\d+)/.exec(stack ?? '');
    return m ? { file: m[1], line: Number(m[2]) } : {};
  };

  for (const level of ['log', 'info', 'warn', 'error', 'debug', 'table', 'dir'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      const at = where(new Error().stack);
      const kind = level === 'debug' || level === 'table' || level === 'dir' ? 'log' : level;
      send(kind, args.map((a) => show(a, 0, new Set())).join(' '), at.file, at.line);
      original(...args);
    };
  }
  console.clear = () => send('info', 'Konsole geleert (console.clear)');

  window.addEventListener('error', (e) => {
    const file = /(script(?:-\d+)?\.js)$/.exec(e.filename ?? '')?.[1];
    send('error', e.message || String(e.error), file, file ? e.lineno : undefined);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const reason = e.reason as { stack?: string } | undefined;
    const at = where(reason?.stack);
    send('error', `Unbehandelte Ablehnung (Promise): ${show(e.reason, 0, new Set())}`, at.file, at.line);
  });
  document.addEventListener('securitypolicyviolation', (e) => {
    const text =
      e.effectiveDirective === 'form-action'
        ? 'Formular nicht abgeschickt: Die Spielwiese sendet nichts. Das submit-Ereignis kommt trotzdem an.'
        : e.effectiveDirective === 'connect-src'
          ? `Netzwerkzugriff blockiert (${e.blockedURI}): Die Spielwiese lädt nichts aus dem Netz.`
          : `Blockiert: ${e.blockedURI || e.effectiveDirective}. Die Spielwiese lädt keine Dateien von außen.`;
    send('warn', text);
  });
  // a link would load another page into the frame; inside the page (#…) it works as usual
  document.addEventListener(
    'click',
    (e) => {
      const a = (e.target as Element | null)?.closest?.('a[href]');
      const href = a?.getAttribute('href') ?? '';
      if (a && !href.startsWith('#')) {
        e.preventDefault();
        send('info', `Link nicht geöffnet: ${href}`);
      }
    },
    true,
  );
  // dialogs would stop the whole app; their text shows in the console, the answer is "abbrechen"
  window.alert = (msg?: unknown) => send('info', `alert: ${show(msg ?? '', 0, new Set())}`);
  window.confirm = (msg?: string) => {
    send('info', `confirm: ${msg ?? ''} (in der Spielwiese immer „Abbrechen“, also false)`);
    return false;
  };
  window.prompt = (msg?: string) => {
    send('info', `prompt: ${msg ?? ''} (in der Spielwiese immer null)`);
    return null;
  };

  // no network (ADR 0006): the CSP does not cover WebRTC (STUN goes out by UDP), so the constructors go. A nested
  // frame is a window of its own that still has them, but a cross-origin one: only a srcdoc can run code in it, and
  // the Trusted Types policy of sandbox.html keeps every srcdoc empty. Removing frames here is the friendly part: it
  // says why an embedded page does not show.
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection'])
    delete (window as unknown as Record<string, unknown>)[name];
  // The methods are taken now: the user's code could replace them on an element or a prototype later. Shadow roots
  // are watched too, the document's observer does not see into them.
  const FRAMES = 'iframe, frame, object, embed';
  const removeNode = Element.prototype.remove;
  const matches = Element.prototype.matches;
  const findInElement = Element.prototype.querySelectorAll;
  const findInRoot = ShadowRoot.prototype.querySelectorAll;
  const observe = MutationObserver.prototype.observe;
  const findIn = (root: Element | ShadowRoot) =>
    root instanceof ShadowRoot ? findInRoot.call(root, FRAMES) : findInElement.call(root, FRAMES);
  const shadowOf = Object.getOwnPropertyDescriptor(Element.prototype, 'shadowRoot')?.get;
  const dropFrame = (el: Element) => {
    removeNode.call(el);
    send('warn', `<${el.localName}> nicht angezeigt: Die Spielwiese bettet keine Seiten ein.`);
  };
  const watch = (root: Document | ShadowRoot) => observe.call(observer, root, { childList: true, subtree: true });
  const sweep = (n: Element) => {
    if (matches.call(n, FRAMES)) return dropFrame(n);
    for (const f of findIn(n)) dropFrame(f);
    const open = shadowOf?.call(n) as ShadowRoot | null | undefined;
    if (open) {
      watch(open);
      for (const f of findIn(open)) dropFrame(f);
    }
  };
  const observer = new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) if (n instanceof Element) sweep(n);
  });
  watch(document);
  const attachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) {
    const root = attachShadow.call(this, init);
    watch(root);
    return root;
  };

  // the loop guard: loops that keep one task busy longer than the limit stop with an error at their line
  let start = 0;
  Object.defineProperty(window, guardName, {
    value: (line: number) => {
      const now = performance.now();
      if (!start) {
        start = now;
        setTimeout(() => {
          start = 0;
        });
      } else if (now - start > loopLimit)
        throw new RangeError(
          `Abgebrochen: Die Schleife in Zeile ${line} lief länger als ${loopLimit / 1000} s. Endlosschleife?`,
        );
    },
  });
  setInterval(() => parent.postMessage({ lp: 1, kind: 'beat' }, '*'), 500);
}

/** The shim as the first <script> of the composed document. */
export const shimScript = (guardName: string) =>
  `<script>(${shim.toString()})(${JSON.stringify(guardName)}, ${LOOP_LIMIT_MS}, ${MAX_MESSAGES});</script>`;
