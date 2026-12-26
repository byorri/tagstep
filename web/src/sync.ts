import { DOC_FORMAT } from '../../shared/document.ts';
import { ApiError, api, flushUploads } from './api.ts';
import { type Draft, drafts } from './local.ts';

export type SyncStatus = 'laden' | 'gespeichert' | 'ungespeichert' | 'speichert' | 'offline' | 'abgemeldet' | 'fehler';
export type Notice = { kind: 'konflikt' | 'aktualisiert' | 'offline-geladen'; text: string };
export type DayData = {
  date: string;
  revision: number;
  doc: unknown[];
  meta: Record<string, unknown>;
  updatedAt: string | null;
};
export type SyncState = {
  status: SyncStatus;
  savedAt: number | null;
  notice: Notice | null;
  error?: string;
  /** Is the newest text in this browser's own store? 'folgt': within a second, 'abgelehnt': refused, 'leer': nothing of this day. */
  onDevice: 'ja' | 'folgt' | 'abgelehnt' | 'leer';
  /** Changes the server has not confirmed. */
  unsent: boolean;
};

export const LOADING: SyncState = { status: 'laden', savedAt: null, notice: null, onDevice: 'leer', unsent: false };

const SAVE_DELAY = 900;
const DRAFT_DELAY = 250;
/** Upper bounds while typing without pause, so a crash mid-sentence loses at most ~1 s locally. */
const DRAFT_MAX_WAIT = 1000;
const SAVE_MAX_WAIT = 5000;
const CONFLICT_TEXT =
  'Dieser Tag wurde gleichzeitig auf einem anderen Gerät geändert. Angezeigt wird der neuere Stand; deine Version liegt als Kopie unter „Versionen“.';

/** How long the next one waits for a connection that hangs. After that the server's revision check decides, as ever. */
const TURN_MAX_WAIT = 5000;
const turns = new Map<string, Promise<unknown>>();

/**
 * One at a time per day in this window: the page that opens, the page just left with its last change, the background
 * sending. Two of them sending the same text at once made the second one a conflict with the first.
 */
function inTurn<T>(date: string, act: () => Promise<T>): Promise<T> {
  const before = turns.get(date);
  const turn = before ? Promise.race([before, new Promise((r) => setTimeout(r, TURN_MAX_WAIT))]).then(act, act) : act();
  turns.set(date, turn);
  const done = () => {
    if (turns.get(date) === turn) turns.delete(date);
  };
  turn.then(done, done);
  return turn;
}

const lockName = (date: string) => `lp-day-${date}`;

/** Marks a day as open for all windows of this browser until the returned function is called or the window closes. */
function markOpen(date: string): () => void {
  let release = () => {};
  const open = new Promise<void>((r) => {
    release = r;
  });
  // the browser has no locks on plain http; two windows are then only told apart by the server's revision check
  navigator.locks?.request(lockName(date), { mode: 'shared' }, () => open).catch(() => {});
  return release;
}

/** Runs `act` unless a page has the day open, here or in another window; that page sends its changes itself. */
function unlessOpen(date: string, act: () => Promise<boolean>): Promise<boolean> {
  if (!navigator.locks) return act();
  return navigator.locks.request(lockName(date), { ifAvailable: true }, (lock) => (lock ? act() : false));
}

/** The days with a page, and days already left whose text neither the browser nor the server took: only this window has it. */
export const openDays = new Set<DaySync>();

/**
 * Keeps one day page in sync:
 * every change goes to IndexedDB within ~250 ms (survives reload, crash, closed tab),
 * then to the server ~1 s after typing stops. The server only accepts a save based on the
 * revision it has, so two devices never overwrite each other silently.
 */
export class DaySync {
  revision = 0;
  doc: unknown[] = [];
  meta: Record<string, unknown> = {};
  /** What the server holds, for the error page; null while this device cannot know. */
  savedDoc: unknown[] | null = null;
  state = LOADING;
  private seq = 0;
  /** Format of `doc`: lower when it came from a draft an older app wrote, which must not replace the day. */
  private format = DOC_FORMAT;
  private savedSeq = 0;
  private saveTimer: number | undefined;
  private draftTimer: number | undefined;
  private draftSince = 0;
  private saveSince = 0;
  private inflight: Promise<void> | null = null;
  private retryDelay = 2000;
  disposed = false;
  private release = () => {};

  date: string;
  private onState: (s: SyncState) => void;
  private applyRemote: (doc: unknown[], meta: Record<string, unknown>) => void;

  constructor(
    date: string,
    onState: (s: SyncState) => void,
    applyRemote: (doc: unknown[], meta: Record<string, unknown>) => void,
  ) {
    this.date = date;
    this.onState = onState;
    this.applyRemote = applyRemote;
  }

  private set(patch: Partial<SyncState>) {
    this.state = { ...this.state, ...patch, unsent: this.dirty };
    if (!this.disposed) this.onState(this.state);
  }

  get dirty() {
    return this.seq !== this.savedSeq;
  }

  load(): Promise<{ doc: unknown[]; meta: Record<string, unknown> }> {
    this.release = markOpen(this.date);
    openDays.add(this);
    return inTurn(this.date, () => this.loadNow());
  }

  private async loadNow(): Promise<{ doc: unknown[]; meta: Record<string, unknown> }> {
    // left again before its turn came: whatever waits on this device is sent in the background
    if (this.disposed) return { doc: this.doc, meta: this.meta };
    const left = [...openDays].find((d) => d !== this && d.date === this.date && d.disposed && d.atRisk);
    if (left) {
      openDays.delete(left);
      this.set({ onDevice: 'abgelehnt' });
    }
    const local = left ? left.draft() : await drafts.get(this.date).catch(() => undefined);
    let server: DayData | null = null;
    try {
      server = await api<DayData>(`/api/days/${this.date}`);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 0) {
        if (e instanceof ApiError && e.status === 401) this.set({ status: 'abgemeldet' });
        else this.set({ status: 'fehler', error: (e as Error).message });
      }
    }
    if (!server) {
      // offline: continue with what this device has
      this.revision = local?.baseRevision ?? 0;
      this.format = local ? (local.format ?? 0) : DOC_FORMAT;
      this.doc = local?.doc ?? [];
      this.meta = local?.meta ?? {};
      if (local?.dirty) this.seq = 1;
      else if (local) this.savedDoc = local.doc;
      this.set({
        onDevice: left ? 'abgelehnt' : local ? 'ja' : 'leer',
        status: local?.dirty ? 'offline' : this.state.status === 'abgemeldet' ? 'abgemeldet' : 'offline',
        notice: {
          kind: 'offline-geladen',
          text: left
            ? 'Keine Verbindung: du siehst deinen Text aus diesem Fenster. Änderungen werden nachgereicht.'
            : local
              ? 'Keine Verbindung: du siehst den zuletzt auf diesem Gerät gespeicherten Stand. Änderungen werden nachgereicht.'
              : 'Keine Verbindung: dieser Tag ist auf diesem Gerät nicht gespeichert. Was du schreibst, wird nachgereicht.',
        },
      });
      if (local?.dirty) this.scheduleSave(3000);
      return { doc: this.doc, meta: this.meta };
    }
    this.savedDoc = server.doc;
    if (local?.dirty && local.baseRevision === server.revision && local.format === DOC_FORMAT) {
      // unsent changes from last time (closed tab, crash, offline): continue with them and send them now
      this.revision = server.revision;
      this.doc = local.doc;
      this.meta = local.meta;
      this.seq = 1;
      this.set({ status: 'ungespeichert', onDevice: left ? 'abgelehnt' : 'ja' });
      this.scheduleSave(200);
      return { doc: this.doc, meta: this.meta };
    }
    if (local?.dirty && (local.baseRevision !== server.revision || local.format !== DOC_FORMAT)) {
      // changed elsewhere meanwhile, or written by an older app that dropped what it did not know:
      // keep this device's version as a copy, show the server version
      const copied = await this.copyToServer(local.baseRevision, local.doc, local.meta);
      if (!copied) {
        // never drop the only copy: keep editing the local version; the next save retries the copy via 409/426
        this.revision = local.baseRevision;
        this.format = local.format ?? 0;
        this.doc = local.doc;
        this.meta = local.meta;
        this.seq = 1;
        this.set({
          status: 'fehler',
          error: 'Konfliktkopie konnte nicht angelegt werden, neuer Versuch folgt',
          onDevice: left ? 'abgelehnt' : 'ja',
        });
        this.scheduleSave(this.retryDelay);
        return { doc: this.doc, meta: this.meta };
      }
      this.set({
        notice: {
          kind: 'konflikt',
          text: 'Dieser Tag wurde auf einem anderen Gerät geändert. Deine ungesendete Version liegt als Kopie unter „Versionen“.',
        },
      });
    }
    this.revision = server.revision;
    this.format = DOC_FORMAT;
    this.doc = server.doc;
    this.meta = server.meta ?? {};
    const kept = await drafts
      .put({
        date: this.date,
        baseRevision: this.revision,
        doc: this.doc,
        meta: this.meta,
        dirty: false,
        changedAt: Date.now(),
        format: DOC_FORMAT,
      })
      .then(
        () => 'ja' as const,
        () => 'leer' as const,
      );
    const savedAt = server.updatedAt ? Date.parse(server.updatedAt) : null;
    this.set({ status: 'gespeichert', savedAt, onDevice: kept });
    return { doc: this.doc, meta: this.meta };
  }

  change(doc: unknown[], meta: Record<string, unknown>) {
    this.doc = doc;
    this.meta = meta;
    this.seq++;
    const { status, onDevice } = this.state;
    this.set({
      status: status === 'offline' || status === 'abgemeldet' ? status : 'ungespeichert',
      // refused stays refused until the store takes something again
      onDevice: onDevice === 'abgelehnt' ? onDevice : 'folgt',
    });
    const now = Date.now();
    if (this.draftTimer === undefined) this.draftSince = now;
    if (now - this.draftSince < DRAFT_MAX_WAIT) {
      window.clearTimeout(this.draftTimer);
      this.draftTimer = window.setTimeout(() => void this.writeDraft(), DRAFT_DELAY);
    } // else: let the pending timer fire instead of pushing it further out
    if (this.saveTimer === undefined) this.saveSince = now;
    if (now - this.saveSince < SAVE_MAX_WAIT) this.scheduleSave(SAVE_DELAY);
  }

  private draft(): Draft {
    return {
      date: this.date,
      baseRevision: this.revision,
      doc: this.doc,
      meta: this.meta,
      dirty: this.dirty,
      changedAt: Date.now(),
      format: this.format,
    };
  }

  private writeDraft(): Promise<void> {
    window.clearTimeout(this.draftTimer);
    this.draftTimer = undefined;
    const seq = this.seq;
    const result = (onDevice: SyncState['onDevice']) => {
      if (this.state.onDevice !== onDevice) this.set({ onDevice });
    };
    return drafts.put(this.draft()).then(
      () => result(seq === this.seq ? 'ja' : 'folgt'),
      // IndexedDB full or blocked: the text now only lives in this tab; say so (and warn before closing, see DayView)
      () => result('abgelehnt'),
    );
  }

  /** True while there are changes that would be lost if this tab closed now. */
  get atRisk() {
    return this.dirty && this.state.onDevice !== 'ja';
  }

  private copyToServer(baseRevision: number, doc: unknown[], meta: Record<string, unknown>): Promise<boolean> {
    return api(`/api/days/${this.date}/conflict-copy`, { method: 'POST', json: { baseRevision, doc, meta } }).then(
      () => true,
      () => false,
    );
  }

  /** True while a change exists that is not yet in IndexedDB. */
  get draftPending() {
    return this.draftTimer !== undefined;
  }

  private scheduleSave(ms: number) {
    window.clearTimeout(this.saveTimer);
    if (this.disposed) return; // after leaving the page dispose() sends once more, then syncOtherDrafts()
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = undefined;
      void this.save();
    }, ms);
  }

  async flush(): Promise<void> {
    if (this.draftPending) await this.writeDraft();
    if (this.dirty) await this.save();
    else if (this.inflight) await this.inflight;
  }

  private save(): Promise<void> {
    if (this.inflight) {
      return this.inflight.then(() => (this.dirty ? this.save() : undefined));
    }
    if (!this.dirty) return Promise.resolve();
    window.clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    this.inflight = this.doSave().finally(() => (this.inflight = null));
    return this.inflight;
  }

  private async doSave(): Promise<void> {
    const seqAtSend = this.seq;
    const doc = this.doc;
    const meta = this.meta;
    this.set({ status: 'speichert' });
    try {
      // a browser store that is blocked must not keep the text from the server
      await flushUploads().catch(() => {});
      const r = await api<{ revision: number }>(`/api/days/${this.date}`, {
        method: 'PUT',
        json: { baseRevision: this.revision, doc, meta, format: this.format },
      });
      this.revision = r.revision;
      this.savedDoc = doc;
      this.savedSeq = seqAtSend;
      this.retryDelay = 2000;
      await this.writeDraft();
      this.set({
        status: this.dirty ? 'ungespeichert' : 'gespeichert',
        savedAt: Date.now(),
        error: undefined,
        notice: this.state.notice?.kind === 'offline-geladen' ? null : this.state.notice,
      });
      if (this.dirty) this.scheduleSave(SAVE_DELAY);
    } catch (e) {
      const err = e as ApiError;
      // 426: this text came from an older app's draft; it is kept as a copy like a conflict
      if (err.status === 409 || err.status === 426) {
        const current = (err.body as { current: DayData }).current;
        // copy the newest local state (including what was typed while the save was under way); repeat if typing continued during the copy
        let copiedSeq = -1;
        for (let i = 0; i < 3 && copiedSeq !== this.seq; i++) {
          const seq = this.seq;
          if (!(await this.copyToServer(this.revision, this.doc, this.meta))) break;
          copiedSeq = seq;
        }
        if (copiedSeq !== this.seq) {
          // copy failed: keep the local version as it is and try again later; nothing is replaced
          await this.writeDraft();
          this.set({ status: 'fehler', error: 'Konfliktkopie konnte nicht angelegt werden, neuer Versuch folgt' });
          this.scheduleSave(this.retryDelay);
          this.retryDelay = Math.min(this.retryDelay * 2, 30_000);
          return;
        }
        this.revision = current.revision;
        this.format = DOC_FORMAT;
        this.doc = current.doc;
        this.savedDoc = current.doc;
        this.meta = current.meta ?? {};
        this.savedSeq = this.seq;
        await this.writeDraft();
        if (!this.disposed) this.applyRemote(this.doc, this.meta);
        this.set({
          status: 'gespeichert',
          savedAt: Date.now(),
          error: undefined,
          notice: { kind: 'konflikt', text: CONFLICT_TEXT },
        });
        return;
      }
      if (err.status === 401) {
        this.set({ status: 'abgemeldet' });
        return;
      }
      await this.writeDraft();
      this.set({ status: err.status === 0 || err.status >= 500 ? 'offline' : 'fehler', error: err.message });
      this.scheduleSave(this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, 30_000);
    }
  }

  /** Called when the connection returns or the login succeeded. */
  retryNow() {
    if (this.dirty) this.scheduleSave(100);
  }

  /** Pick up changes made on another device while this page is open and unchanged here. */
  async poll(): Promise<void> {
    if (this.dirty || this.inflight || this.disposed) return;
    try {
      const server = await api<DayData>(`/api/days/${this.date}`);
      if (this.dirty || this.inflight) return;
      if (server.revision === this.revision) {
        // the server is back and has what is shown here
        if (this.state.status === 'offline') {
          const savedAt = server.updatedAt ? Date.parse(server.updatedAt) : null;
          const { notice } = this.state;
          this.set({ status: 'gespeichert', savedAt, notice: notice?.kind === 'offline-geladen' ? null : notice });
        }
        return;
      }
      this.revision = server.revision;
      this.doc = server.doc;
      this.savedDoc = server.doc;
      this.meta = server.meta ?? {};
      await this.writeDraft();
      this.applyRemote(this.doc, this.meta);
      this.set({
        status: 'gespeichert',
        savedAt: server.updatedAt ? Date.parse(server.updatedAt) : Date.now(),
        notice: { kind: 'aktualisiert', text: 'Auf einem anderen Gerät geändert und neu geladen.' },
      });
    } catch (e) {
      // the only sign of "offline" is the own server: the browser also says so on a PC without network that runs it itself
      const gone = e instanceof ApiError && e.status === 0;
      if (gone && !this.dirty && !this.inflight && this.state.status === 'gespeichert') this.set({ status: 'offline' });
    }
  }

  clearNotice() {
    this.set({ notice: null });
  }

  dispose() {
    this.disposed = true;
    window.clearTimeout(this.saveTimer);
    if (this.draftPending) void this.writeDraft();
    // unsent changes are in IndexedDB now; send them in the background, the next load() waits for that
    void this.sendLast();
  }

  /** After the page is gone. What neither the browser nor the server took stays in openDays, for the next try. */
  sendLast(): Promise<void> {
    return inTurn(this.date, () => this.save())
      .catch(() => {})
      .then(() => {
        this.release();
        if (!this.atRisk) openDays.delete(this);
      });
  }
}

/** Sends unsent drafts of other days (e.g. written offline yesterday, never reopened). */
export async function syncOtherDrafts(except: string | null): Promise<number> {
  for (const day of openDays) if (day.disposed && day.atRisk) await day.sendLast();
  let left = 0;
  let list: Draft[] = [];
  try {
    list = (await drafts.all()).filter((d) => d.dirty && d.date !== except);
  } catch {
    return 0;
  }
  if (!list.length) return 0;
  await flushUploads();
  for (const { date } of list) {
    if (!(await inTurn(date, () => unlessOpen(date, () => sendDraft(date))).catch(() => false))) left++;
  }
  return left;
}

/** Sends one draft as it is now; false when it is still waiting afterwards. */
async function sendDraft(date: string): Promise<boolean> {
  const d = await drafts.get(date);
  if (!d?.dirty) return true; // the page that was just left has sent it meanwhile
  try {
    const r = await api<{ revision: number }>(`/api/days/${date}`, {
      method: 'PUT',
      json: { baseRevision: d.baseRevision, doc: d.doc, meta: d.meta, format: d.format },
    });
    await drafts.put({ ...d, baseRevision: r.revision, dirty: false });
    return true;
  } catch (e) {
    const err = e as ApiError;
    if (err.status !== 409 && err.status !== 426) return false;
    await api(`/api/days/${date}/conflict-copy`, {
      method: 'POST',
      json: { baseRevision: d.baseRevision, doc: d.doc, meta: d.meta },
    });
    await drafts.remove(date); // only drop the local draft once the server holds it as a copy
    return true;
  }
}
