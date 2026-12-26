// The update function of the installed app (ADR 0011): state, check, download, installation through the Windows
// starter, result after the restart and the way back. Only `windows` installs; `docker` only informs; `local` (an
// installation from source and development) has no update function at all.
import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { backupTo, localBackupDir } from './backup.ts';
import { checkBackup } from './backupCheck.ts';
import type { Deployment } from './config.ts';
import { filesDir } from './files.ts';
import {
  forgetGrant,
  freshToken,
  type Grant,
  LoginGone,
  LoginNotStored,
  pollDeviceLogin,
  readGrant,
  readLogin,
  startDeviceLogin,
  writeGrant,
} from './githubLogin.ts';
import { type Channel, channelOf, compareVersions, type Manifest, type ReleaseKey, verifyManifest } from './release.ts';
import {
  type Asset,
  checkForUpdate,
  downloadSetup,
  type Feed,
  FeedError,
  type Fetch,
  findVersion,
} from './updateFeed.ts';
import type { Vault } from './windowsVault.ts';

const OPEN = 'OFFEN';
/** a daily check, spread over the day; never right at the start */
const CHECK_EVERY_MS = 24 * 3600_000;
const FIRST_CHECK_MIN_MS = 10 * 60_000;
const FIRST_CHECK_SPREAD_MS = 50 * 60_000;
const NOTES_MAX_CHARS = 20_000;

export type UpdateProduct = {
  appId: string;
  release: { releaseRepository: string; keys: ReleaseKey[]; githubAppClientId?: string };
};

/** A manifest as it was signed (base64 bytes) with its detached signature; checked again whenever it is used. */
type Signed = { manifest: string; signature: string };

type Stored = {
  /** null: not asked yet (the first start of a version with the update function asks once) */
  auto: boolean | null;
  lastCheck?: string;
  error?: { kind: string; message: string; at: string };
  sequences: Partial<Record<Channel, number>>;
  /** the offer as signed; this file alone is not trusted, so it is checked again before anything is shown or run */
  offer?: Signed & { page: string; setup?: Asset; source: 'github' | 'datei' };
  /** the setups in updates/, each by its own signed manifest, which names file, size and SHA-256 */
  setups: Signed[];
  install?: {
    version: string;
    from: string;
    target: 'neu' | 'vorher';
    at: string;
    /** the checked snapshot written right before (backups/db) */
    backup: string;
    /** the database schema before: going back to an older program is only safe while it is unchanged */
    schema: number;
    /** file name in logs/ */
    log: string;
  };
  result?: {
    ok: boolean;
    from: string;
    to: string;
    target: 'neu' | 'vorher';
    at: string;
    backup: string;
    schema: number;
    message?: string;
    log?: string;
    /** shown once on the start page, then only in the settings */
    seen?: boolean;
  };
};

export type UpdateStatus = {
  enabled: boolean;
  canInstall: boolean;
  deployment: Deployment;
  installed: string;
  /** for the Docker hint: which image file to load */
  arch: string;
  channel: Channel | null;
  auto: boolean | null;
  lastCheck?: string;
  error?: { kind: string; message: string; at: string };
  login: {
    offered: boolean;
    connected?: { login?: string; since: string };
    pending?: { userCode: string; verificationUri: string; expiresAt: string };
  };
  offer?: {
    version: string;
    channel: Channel;
    released: string;
    notes: string;
    migration: boolean;
    size: number;
    page: string;
    source: 'github' | 'datei';
    blockedBy?: string;
    downloadable: boolean;
    downloaded: boolean;
    /** after this update, the way back with one click is ready (setup of the installed version kept, same schema) */
    wayBack: boolean;
  };
  download?: { bytes: number; total: number; error?: string };
  install?: Stored['install'];
  result?: Stored['result'];
  rollback?: { version: string; possible: boolean; reason?: string };
};

export type UpdateDeps = {
  home: string;
  deployment: Deployment;
  installed: string;
  product: UpdateProduct;
  db: DatabaseSync;
  fetch?: Fetch;
  now?: () => Date;
  /** tells the Windows starter what to run (its output channel, server/main.ts) */
  signalStarter?: (line: string) => void;
  /** protects the GitHub sign-in (Windows); without it the file rights must (Docker) */
  vault?: Vault;
};

/** errors that a new or removed sign-in settles */
const LOGIN_ERRORS = ['zugang', 'speichern'];

export const updatesDir = (home: string) => join(home, 'updates');
const statusFile = (home: string) => join(updatesDir(home), 'status.json');

async function sha256File(path: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return h.digest('hex');
}

export class Updates {
  readonly d: UpdateDeps;
  private state: Stored;
  private pending?: {
    deviceCode: string;
    userCode: string;
    verificationUri: string;
    interval: number;
    expiresAt: number;
    timer?: NodeJS.Timeout;
  };
  private download?: { bytes: number; total: number; error?: string; running: boolean };
  /** raised by connect, cancel and disconnect: an answer from GitHub that arrives later is not saved */
  private loginRun = 0;
  private checking?: Promise<UpdateStatus>;
  private timer?: NodeJS.Timeout;

  constructor(d: UpdateDeps) {
    this.d = d;
    mkdirSync(updatesDir(d.home), { recursive: true });
    this.state = this.read();
  }

  private now = () => (this.d.now ? this.d.now() : new Date());
  private get enabled() {
    return (
      this.d.deployment !== 'local' &&
      channelOf(this.d.installed) !== null &&
      this.d.product.release.releaseRepository !== OPEN
    );
  }
  private get channels(): Channel[] {
    return channelOf(this.d.installed) === 'beta' ? ['beta', 'stable'] : ['stable'];
  }
  private get clientId(): string | undefined {
    const id = this.d.product.release.githubAppClientId;
    return id && id !== OPEN ? id : undefined;
  }

  private read(): Stored {
    try {
      const s = JSON.parse(readFileSync(statusFile(this.d.home), 'utf8')) as Stored;
      return { ...s, sequences: s.sequences ?? {}, setups: s.setups ?? [] };
    } catch {
      return { auto: null, sequences: {}, setups: [] };
    }
  }

  private save(): void {
    const file = statusFile(this.d.home);
    writeFileSync(`${file}.neu`, JSON.stringify(this.state, null, 2));
    renameSync(`${file}.neu`, file);
  }

  /** Called once at server start: the result of an update that was handed to the starter before. */
  start(): void {
    if (!this.clientId) this.dropLogin();
    const inst = this.state.install;
    const refusedFile = join(updatesDir(this.d.home), 'setup-fehler.txt');
    const refused = existsSync(refusedFile) ? readFileSync(refusedFile, 'utf8').trim() : '';
    rmSync(refusedFile, { force: true });
    if (inst) {
      const ok = this.d.installed === inst.version;
      const { version: to, from, target, backup, schema } = inst;
      this.state.result = { ok, from, to, target, backup, schema, at: this.now().toISOString() };
      if (ok) this.state.offer = target === 'neu' ? undefined : this.state.offer;
      else {
        this.state.result.message =
          refused ||
          `Das Update auf ${to} wurde nicht abgeschlossen. ${this.d.installed} läuft weiter, die Daten sind unverändert.`;
        this.state.result.log = inst.log;
      }
      this.state.install = undefined;
      this.save();
    }
    if (!this.enabled) return;
    const first = FIRST_CHECK_MIN_MS + Math.floor(Math.random() * FIRST_CHECK_SPREAD_MS);
    this.timer = setTimeout(() => void this.autoCheck(), first);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.pending?.timer) clearTimeout(this.pending.timer);
  }

  private async autoCheck(): Promise<void> {
    const last = this.state.lastCheck ? Date.parse(this.state.lastCheck) : 0;
    if (this.state.auto === true && this.now().getTime() - last >= CHECK_EVERY_MS) await this.check().catch(() => {});
    this.timer = setTimeout(() => void this.autoCheck(), 3600_000);
    this.timer.unref?.();
  }

  status(): UpdateStatus {
    const grant = readLogin(this.d.home);
    const offer = this.offerManifest();
    const s = this.state;
    const previous = s.result?.ok && s.result.target === 'neu' ? s.result.from : undefined;
    return {
      enabled: this.enabled,
      canInstall: this.enabled && this.d.deployment === 'windows',
      deployment: this.d.deployment,
      installed: this.d.installed,
      arch: process.arch === 'x64' ? 'amd64' : process.arch,
      channel: channelOf(this.d.installed),
      auto: s.auto,
      lastCheck: s.lastCheck,
      error: s.error,
      login: {
        offered: !!this.clientId,
        connected: grant ? { login: grant.login, since: grant.connectedAt } : undefined,
        pending: this.pending
          ? {
              userCode: this.pending.userCode,
              verificationUri: this.pending.verificationUri,
              expiresAt: new Date(this.pending.expiresAt).toISOString(),
            }
          : undefined,
      },
      offer:
        offer && s.offer
          ? {
              version: offer.version,
              channel: offer.channel,
              released: offer.released,
              notes: offer.notes.slice(0, NOTES_MAX_CHARS),
              migration: offer.migration,
              size: offer.windows.size,
              page: s.offer.page,
              source: s.offer.source,
              blockedBy: this.blockedBy(offer),
              downloadable: !!s.offer.setup,
              downloaded: !!this.kept(offer),
              wayBack: !offer.migration && !!this.kept(this.d.installed),
            }
          : undefined,
      download: this.download
        ? { bytes: this.download.bytes, total: this.download.total, error: this.download.error }
        : undefined,
      install: s.install,
      result: s.result,
      rollback: previous ? this.rollback(previous, !!this.kept(previous)) : undefined,
    };
  }

  private rollback(version: string, setupKept: boolean): UpdateStatus['rollback'] {
    const schema = (this.d.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (schema !== this.state.result?.schema)
      return {
        version,
        possible: false,
        reason: `Die Daten wurden für ${this.d.installed} umgestellt; ${version} kann sie nicht lesen. Zurück geht nur über „Sicherung wiederherstellen“ mit der Sicherung von vor dem Update.`,
      };
    if (!setupKept)
      return { version, possible: false, reason: 'Das Setup der vorigen Version ist nicht mehr vorhanden.' };
    return { version, possible: true };
  }

  /**
   * Signed bytes checked again: key, product, and, unless `expired` is allowed (only for kept setups: the way back
   * to a version that ran here before), a channel this installation takes and the expiry date.
   */
  private verify(s: Signed, expired = false): Manifest | undefined {
    try {
      const bytes = Buffer.from(s.manifest, 'base64');
      const m = JSON.parse(bytes.toString('utf8')) as Manifest;
      // from beta to stable, the kept beta setup is still the way back
      if (!expired && !this.channels.includes(m.channel)) return undefined;
      return verifyManifest(bytes, s.signature, {
        keys: this.d.product.release.keys,
        appId: this.d.product.appId,
        channel: m.channel,
        now: expired ? new Date(Date.parse(m.released)) : this.now(),
      });
    } catch {
      return undefined;
    }
  }

  /** The offer, if it still verifies today and is newer than what runs. */
  private offerManifest(): Manifest | undefined {
    const m = this.state.offer && this.verify(this.state.offer);
    // never one older than a release seen since (a replay kept in the status file)
    const floor = m ? (this.state.sequences[m.channel] ?? 0) : 0;
    return m && compareVersions(m.version, this.d.installed) > 0 && m.sequence >= floor ? m : undefined;
  }

  private blockedBy(m: Manifest): string | undefined {
    return m.minFrom && compareVersions(this.d.installed, m.minFrom) < 0 ? m.minFrom : undefined;
  }

  /**
   * The kept setup of a version, or exactly the one an offer names: its manifest verified again, its file present
   * (the content is checked on install).
   */
  private kept(want: string | Manifest): { m: Manifest; path: string } | undefined {
    for (const k of this.state.setups) {
      const m = this.verify(k, true);
      const offer = typeof want === 'string' ? undefined : want;
      if (m?.version !== (offer?.version ?? want) || (offer && m.windows.sha256 !== offer.windows.sha256)) continue;
      const path = join(updatesDir(this.d.home), m.windows.file);
      return existsSync(path) ? { m, path } : undefined;
    }
    return undefined;
  }

  setAuto(on: boolean): UpdateStatus {
    this.state.auto = on;
    this.save();
    return this.status();
  }

  dismissResult(): UpdateStatus {
    if (this.state.result) this.state.result.seen = true;
    this.save();
    return this.status();
  }

  private async feed(): Promise<Feed> {
    const feed: Feed = { repo: this.d.product.release.releaseRepository, fetch: this.d.fetch };
    if (!this.clientId) return feed;
    const run = this.loginRun;
    try {
      const grant = readGrant(this.d.home, this.d.vault);
      if (!grant) return feed;
      const { token, renewed } = await freshToken(this.clientId, grant, this.d.fetch);
      if (renewed && run === this.loginRun) writeGrant(this.d.home, renewed, this.d.vault);
      return { ...feed, token };
    } catch (e) {
      if (e instanceof LoginGone) throw new FeedError('zugang', e.message);
      if (e instanceof LoginNotStored) throw new FeedError('speichern', e.message);
      throw new FeedError('offline', (e as Error).message);
    }
  }

  /** One check; a second request while one runs gets the same answer. */
  check(): Promise<UpdateStatus> {
    if (!this.enabled) return Promise.resolve(this.status());
    this.checking ??= this.runCheck().finally(() => {
      this.checking = undefined;
    });
    return this.checking;
  }

  private async runCheck(): Promise<UpdateStatus> {
    const at = this.now().toISOString();
    try {
      const feed = await this.feed();
      const r = await checkForUpdate({
        feed,
        keys: this.d.product.release.keys,
        appId: this.d.product.appId,
        installed: this.d.installed,
        channels: this.channels,
        lastSequence: this.state.sequences,
        now: this.now(),
      });
      for (const f of r.newest)
        this.state.sequences[f.manifest.channel] = Math.max(
          this.state.sequences[f.manifest.channel] ?? 0,
          f.manifest.sequence,
        );
      this.state.offer = r.offer
        ? {
            manifest: r.offer.raw.bytes.toString('base64'),
            signature: r.offer.raw.signature,
            page: r.offer.page,
            setup: r.offer.setup,
            source: 'github',
          }
        : undefined;
      this.state.error = undefined;
    } catch (e) {
      const kind = e instanceof FeedError ? e.kind : 'offline';
      // an invalid or expired offer is never kept; a missing connection leaves the last valid one in place
      if (kind === 'ungueltig' || kind === 'abgelaufen') this.state.offer = undefined;
      this.state.error = { kind, message: (e as Error).message, at };
    }
    this.state.lastCheck = at;
    this.save();
    return this.status();
  }

  /** This version asks GitHub without a sign-in: one left by an older version goes (ADR 0016). */
  private dropLogin(): void {
    try {
      forgetGrant(this.d.home);
    } catch {
      return; // held by another program: the next start tries again, the app must start anyway
    }
    if (!LOGIN_ERRORS.includes(this.state.error?.kind ?? '')) return;
    this.state.error = undefined;
    this.save();
  }

  // ---- GitHub sign-in -----------------------------------------------------------------------------------------
  async connect(): Promise<UpdateStatus> {
    if (!this.clientId) throw new Error('Die GitHub-Anmeldung ist in dieser Version nicht eingerichtet.');
    if (this.pending?.timer) clearTimeout(this.pending.timer);
    const run = ++this.loginRun;
    const s = await startDeviceLogin(this.clientId, this.d.fetch);
    if (run !== this.loginRun) return this.status();
    this.pending = { ...s, expiresAt: Date.now() + s.expiresIn * 1000 };
    this.schedulePoll();
    return this.status();
  }

  private schedulePoll(): void {
    const p = this.pending;
    if (!p || !this.clientId) return;
    const clientId = this.clientId;
    const run = this.loginRun;
    p.timer = setTimeout(async () => {
      if (this.pending !== p || run !== this.loginRun) return;
      if (Date.now() > p.expiresAt) {
        this.pending = undefined;
        return;
      }
      try {
        const r = await pollDeviceLogin(clientId, p.deviceCode, this.d.fetch);
        if (this.pending !== p || run !== this.loginRun) return; // cancelled or disconnected meanwhile
        if (r.state === 'fertig') {
          writeGrant(this.d.home, r.grant, this.d.vault);
          this.pending = undefined;
          if (LOGIN_ERRORS.includes(this.state.error?.kind ?? '')) this.state.error = undefined;
          this.save();
          void this.check();
          return;
        }
        if (r.state !== 'wartet') {
          this.pending = undefined;
          return;
        }
        if (r.interval) p.interval = r.interval;
      } catch (e) {
        if (e instanceof LoginNotStored) {
          this.pending = undefined;
          this.state.error = { kind: 'speichern', message: e.message, at: this.now().toISOString() };
          this.save();
          return;
        }
        // a dropped connection while waiting: try again at the next interval
      }
      this.schedulePoll();
    }, p.interval * 1000);
    p.timer.unref?.();
  }

  cancelConnect(): UpdateStatus {
    if (this.pending?.timer) clearTimeout(this.pending.timer);
    this.pending = undefined;
    this.loginRun++;
    return this.status();
  }

  disconnect(): UpdateStatus {
    this.cancelConnect();
    forgetGrant(this.d.home);
    if (LOGIN_ERRORS.includes(this.state.error?.kind ?? '')) this.state.error = undefined;
    this.save();
    return this.status();
  }

  // ---- download ----------------------------------------------------------------------------------------------
  /** Starts the download of the offered setup and of the installed version's setup (the way back); returns at once. */
  startDownload(): UpdateStatus {
    const m = this.offerManifest();
    const o = this.state.offer;
    if (!this.enabled || this.d.deployment !== 'windows') throw new Error('Laden gibt es nur in der Windows-App.');
    if (!m || !o?.setup) throw new Error('Es gibt kein Update zum Laden.');
    const blockedBy = this.blockedBy(m);
    if (blockedBy) throw new Error(`Bitte zuerst auf ${blockedBy} aktualisieren.`);
    if (this.download?.running) return this.status();
    this.download = { bytes: 0, total: m.windows.size, running: true };
    void (async () => {
      try {
        const feed = await this.feed();
        const dir = updatesDir(this.d.home);
        await downloadSetup(feed, { manifest: m, setup: o.setup }, dir, (bytes, total) => {
          if (this.download) Object.assign(this.download, { bytes, total });
        });
        this.keep(o);
        // the way back; without it the dialog says that going back takes the old setup by hand
        await this.fetchCurrentSetup(feed).catch(() => {});
        this.download = undefined;
      } catch (e) {
        this.download = { bytes: 0, total: m.windows.size, running: false, error: (e as Error).message };
      }
    })();
    return this.status();
  }

  /** The setup of the version that runs now, from its own signed release, kept for "Vorherige Version". */
  private async fetchCurrentSetup(feed: Feed): Promise<void> {
    if (this.kept(this.d.installed)) return;
    const channel = channelOf(this.d.installed);
    if (!channel) return;
    const o = { feed, keys: this.d.product.release.keys, appId: this.d.product.appId, now: this.now() };
    const found = await findVersion(o, channel, this.d.installed);
    if (!found?.setup) return;
    await downloadSetup(feed, found, updatesDir(this.d.home));
    this.keep({ manifest: found.raw.bytes.toString('base64'), signature: found.raw.signature });
  }

  private keep(k: Signed): void {
    const version = (x: Signed) => this.verify(x, true)?.version;
    const s = this.state;
    s.setups = [{ manifest: k.manifest, signature: k.signature }, ...s.setups.filter((x) => version(x) !== version(k))];
    // the offered and the installed version stay, and the one the last update came from; older setups go
    const wanted = new Set([this.d.installed, this.offerManifest()?.version, s.result?.from].filter(Boolean));
    const keep = s.setups.filter((x) => wanted.has(version(x)));
    const files = new Set(keep.map((x) => this.verify(x, true)?.windows.file));
    for (const f of readdirSync(updatesDir(this.d.home)))
      if (f.endsWith('.exe') && !files.has(f))
        rmSync(join(updatesDir(this.d.home), f), { force: true, recursive: true });
    s.setups = keep;
    this.save();
  }

  // ---- the way without GitHub: files downloaded by hand ------------------------------------------------------
  importManifest(manifestText: string, signature: string): UpdateStatus {
    const bytes = Buffer.from(manifestText, 'utf8');
    let channel: Channel;
    try {
      channel = (JSON.parse(manifestText) as Manifest).channel;
    } catch {
      throw new Error('Das ist keine Update-Information (manifest-….json).');
    }
    if (!this.channels.includes(channel))
      throw new Error(`Diese Installation nimmt keine Versionen aus dem Kanal ${channel}.`);
    const m = verifyManifest(bytes, signature, {
      keys: this.d.product.release.keys,
      appId: this.d.product.appId,
      channel,
      lastSequence: (this.state.sequences[channel] ?? 0) - 1,
      now: this.now(),
    });
    if (compareVersions(m.version, this.d.installed) <= 0)
      throw new Error(`${m.version} ist nicht neuer als die installierte Version.`);
    this.state.sequences[channel] = Math.max(this.state.sequences[channel] ?? 0, m.sequence);
    this.state.offer = { manifest: bytes.toString('base64'), signature, page: '', source: 'datei' };
    this.save();
    return this.status();
  }

  /** The setup chosen by hand, kept only when its SHA-256 matches the imported manifest (which also fixes its size). */
  async importSetup(file: string): Promise<UpdateStatus> {
    const m = this.offerManifest();
    const o = this.state.offer;
    try {
      if (!m || !o) throw new Error('Bitte zuerst die Update-Information auswählen.');
      const w = m.windows;
      const sha = await sha256File(file);
      if (sha !== w.sha256)
        throw new Error('Das Setup passt nicht zur Update-Information (Prüfsumme anders). Nichts wurde übernommen.');
      renameSync(file, join(updatesDir(this.d.home), w.file));
      this.keep(o);
      return this.status();
    } finally {
      rmSync(file, { force: true });
    }
  }

  // ---- installation (Windows) --------------------------------------------------------------------------------
  /**
   * Writes and checks the backup, then hands the verified setup to the starter, which installs it right away. The
   * caller (the app) has made sure every entry is saved. Nothing is installed without a checked backup, and what the
   * starter gets (file name and SHA-256) comes from a signed manifest checked here, never from the status file.
   */
  async install(target: 'neu' | 'vorher' = 'neu'): Promise<UpdateStatus> {
    if (this.d.deployment !== 'windows' || !this.d.signalStarter)
      throw new Error('Installieren gibt es nur in der Windows-App.');
    let want: string | Manifest;
    if (target === 'neu') {
      const m = this.offerManifest();
      if (!m) throw new Error('Es gibt kein geladenes Update.');
      const blockedBy = this.blockedBy(m);
      if (blockedBy) throw new Error(`Bitte zuerst auf ${blockedBy} aktualisieren.`);
      want = m;
    } else {
      const back = this.status().rollback;
      if (!back?.possible) throw new Error(back?.reason ?? 'Es gibt keine vorige Version.');
      want = back.version;
    }
    const kept = this.kept(want);
    if (!kept) throw new Error('Das Setup ist nicht (mehr) geladen.');
    const { version, windows: w } = kept.m;
    if ((await sha256File(kept.path)) !== w.sha256) {
      rmSync(kept.path, { force: true });
      throw new Error('Das geladene Setup ist beschädigt und wurde gelöscht. Bitte neu laden.');
    }
    const label = `vor-update-${version.replace(/[^0-9A-Za-z.-]/g, '_')}`;
    const b = backupTo(this.d.db, this.d.home, localBackupDir(this.d.home), { label });
    if (!b.ok || !b.snapshot)
      throw new Error(
        `Die Sicherung vor dem Update ist fehlgeschlagen: ${b.error ?? 'unbekannt'}. Es wird nichts installiert.`,
      );
    // checked on its own: every file the snapshot needs must be in the backup, read back against its checksum
    const check = await checkBackup(join(localBackupDir(this.d.home), 'db', b.snapshot), [
      join(localBackupDir(this.d.home), 'files'),
    ]);
    // a picture that was already missing in the data is no reason to refuse; one that was not copied is
    const notCopied = check.missingFiles.filter((f) => existsSync(join(filesDir(this.d.home), f)));
    if (check.problems.length || notCopied.length)
      throw new Error(
        `Die Sicherung vor dem Update ist unvollständig (${[...check.problems, ...notCopied].join(', ')}). Es wird nichts installiert.`,
      );
    const schema = (this.d.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    const log = `update-${version.replace(/[^0-9A-Za-z.-]/g, '_')}.log`;
    this.state.install = {
      version,
      from: this.d.installed,
      target,
      at: this.now().toISOString(),
      backup: b.snapshot,
      schema,
      log,
    };
    this.state.result = undefined;
    this.save();
    this.d.signalStarter(`LERNPILOT_UPDATE ${JSON.stringify({ file: w.file, sha256: w.sha256, log })}`);
    return this.status();
  }

  /** Files in updates/ that no kept setup names (left from a cut download or an older version). */
  tidy(): void {
    const names = new Set(this.state.setups.map((k) => this.verify(k, true)?.windows.file));
    for (const f of readdirSync(updatesDir(this.d.home)))
      if ((f.endsWith('.exe') && !names.has(f)) || f.endsWith('.part'))
        // recursive: a folder of that name must not stop the start of the app
        rmSync(join(updatesDir(this.d.home), f), { force: true, recursive: true });
  }

  /** for tests */
  grant(): Grant | undefined {
    return readGrant(this.d.home, this.d.vault);
  }
}
