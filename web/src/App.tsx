import { type ReactNode, useCallback, useEffect, useState } from 'react';
import type { UpdateStatus } from '../../server/updates.ts';
import { APP_NAME } from '../../shared/product.ts';
import { ApiError, api, flushUploads } from './api.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { Icon } from './components/Icon.tsx';
import { applyCodeLanguages, type CodeLanguages } from './editor/languages.ts';
import { localToday } from './lib/dates.ts';
import { watchDaysOff } from './lib/daysOff.ts';
import { UNAUTHORIZED_EVENT } from './lib/events.ts';
import { setOpensLinks } from './lib/externalLinks.ts';
import { useMedia } from './lib/hooks.ts';
import { dayHref, useRoute } from './lib/route.ts';
import {
  ColorSchemeContext,
  loadThemeSetting,
  loadWidthSetting,
  saveThemeSetting,
  saveWidthSetting,
  type ThemeSetting,
  useColorScheme,
  type WidthSetting,
} from './lib/theme.ts';
import { requestPersistentStorage } from './local.ts';
import { syncOtherDrafts } from './sync.ts';
import { CommandPalette } from './views/CommandPalette.tsx';
import { DayView } from './views/day/DayView.tsx';
import { ErrorView } from './views/ErrorView.tsx';
import { HelpDialog } from './views/HelpDialog.tsx';
import { LoginView } from './views/LoginView.tsx';
import { MarkersView } from './views/MarkersView.tsx';
import { OverviewView } from './views/OverviewView.tsx';
import { PrintView } from './views/PrintView.tsx';
import { ReviewView } from './views/ReviewView.tsx';
import { SearchView } from './views/SearchView.tsx';
import { SettingsView } from './views/SettingsView.tsx';
import { Sidebar } from './views/Sidebar.tsx';
import { LATER_KEY, UPDATES_EVENT } from './views/settings/UpdateSettings.tsx';
import { TopicsView } from './views/TopicsView.tsx';

export type Session = {
  authenticated: boolean;
  setupNeeded: boolean;
  version: string;
  /** how the server runs, and whether it can show a window for a new password on this PC (ADR 0018) */
  deployment?: string;
  resetWindow?: boolean;
  /** the server passes links to other sites on to the default browser (lib/externalLinks.ts) */
  opensLinks?: boolean;
};

/** Browser bar colour per scheme (the page header colour), see also index.html. */
const THEME_COLOR = { dark: '#12171D', light: '#0A6B73' } as const;
const SIDEBAR_KEY = 'lp-side';
/** Ask the server again while the app started without a connection. */
const OFFLINE_RETRY_MS = 30_000;
/** Send drafts of other days and pending images now and then, also without a new edit. */
const BACKGROUND_SYNC_MS = 60_000;

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [offlineStart, setOfflineStart] = useState(false);
  const [theme, setThemeState] = useState<ThemeSetting>(loadThemeSetting);
  const [width, setWidthState] = useState<WidthSetting>(loadWidthSetting);
  const colorScheme = useColorScheme(theme);
  const route = useRoute();
  const wide = useMedia('(min-width: 860px)');
  const [sideOpen, setSideOpen] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== 'zu');
  const [drawer, setDrawer] = useState(false);
  const [focus, setFocus] = useState(false);
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [updates, setUpdates] = useState<UpdateStatus | null>(null);

  const loadSession = useCallback(async () => {
    try {
      const s = await api<Session>('/api/session');
      setOpensLinks(s.opensLinks ?? false);
      setSession(s);
      setOfflineStart(false);
    } catch (e) {
      // offline at startup: open the app anyway with what this device has stored
      if (e instanceof ApiError && e.status === 0) setOfflineStart(true);
    }
  }, []);

  useEffect(() => {
    void loadSession();
    void requestPersistentStorage();
    const onUnauth = () => setSession((s) => (s ? { ...s, authenticated: false } : s));
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauth);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauth);
  }, [loadSession]);

  // started offline: ask again once the connection is back, so background sending starts
  useEffect(() => {
    if (!offlineStart) return;
    const retry = () => void loadSession();
    window.addEventListener('online', retry);
    const t = window.setInterval(retry, OFFLINE_RETRY_MS);
    return () => {
      window.removeEventListener('online', retry);
      window.clearInterval(t);
    };
  }, [offlineStart, loadSession]);

  // send what is still waiting (other days, images) when the connection is back
  const openDay = route.view === 'tag' ? route.date : null;
  const authenticated = session?.authenticated ?? false;
  useEffect(() => {
    if (!authenticated) return;
    const kick = () => {
      void flushUploads();
      void syncOtherDrafts(openDay);
    };
    kick();
    window.addEventListener('online', kick);
    const t = window.setInterval(kick, BACKGROUND_SYNC_MS);
    return () => {
      window.removeEventListener('online', kick);
      window.clearInterval(t);
    };
  }, [authenticated, openDay]);

  // code languages are chosen once for all devices; without a connection the last known choice stays
  useEffect(() => {
    if (!authenticated) return;
    api<{ codeLanguages: CodeLanguages }>('/api/preferences')
      .then((p) => applyCodeLanguages(p.codeLanguages))
      .catch(() => {});
    watchDaysOff();
  }, [authenticated]);

  // a new version: a dot at "Einstellungen"; after an update its result once on top (ADR 0011). Reads only the
  // server's stored state, never GitHub; again when the window comes back, so a daily check shows up without reload.
  useEffect(() => {
    if (!authenticated) return;
    const read = () =>
      api<UpdateStatus>('/api/updates')
        .then(setUpdates)
        .catch(() => {});
    read();
    window.addEventListener(UPDATES_EVENT, read);
    window.addEventListener('focus', read);
    return () => {
      window.removeEventListener(UPDATES_EVENT, read);
      window.removeEventListener('focus', read);
    };
  }, [authenticated]);
  const updateDot = !!updates?.offer && localStorage.getItem(LATER_KEY) !== updates.offer.version;
  const updateResult = updates?.result && !updates.result.seen ? updates.result : null;
  const dismissResult = () =>
    api<UpdateStatus>('/api/updates/dismiss', { method: 'POST', json: {} })
      .then(setUpdates)
      .catch(() => {});

  // paper is white: the print view always uses the light colours
  const scheme = route.view === 'druck' ? 'light' : colorScheme;
  useEffect(() => {
    document.documentElement.dataset.theme = scheme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[scheme]);
  }, [scheme]);

  useEffect(() => {
    document.documentElement.dataset.width = width;
  }, [width]);

  const setWidth = (setting: WidthSetting) => {
    saveWidthSetting(setting);
    setWidthState(setting);
  };
  const setTheme = (setting: ThemeSetting) => {
    saveThemeSetting(setting);
    setThemeState(setting);
  };
  const toggleSide = useCallback(() => {
    if (!wide) return setDrawer((d) => !d);
    setSideOpen((o) => {
      localStorage.setItem(SIDEBAR_KEY, o ? 'zu' : 'auf');
      return !o;
    });
  }, [wide]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette(true);
      } else if (mod && !e.altKey && (e.key === '<' || e.key === '\\')) {
        e.preventDefault();
        toggleSide();
      } else if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFocus((f) => !f);
      } else if (e.key === '?' && !mod && !isTyping(e.target)) {
        e.preventDefault();
        setHelp(true);
      } else if (e.key === 'Escape' && focus && !isTyping(e.target)) {
        setFocus(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleSide, focus]);

  // a new page closes the drawer menu on narrow screens
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on navigation, the values are only the trigger
  useEffect(() => setDrawer(false), [route.view, openDay]);

  if (!session && !offlineStart)
    return (
      <div className="lp-boot" aria-busy="true">
        {APP_NAME} wird geladen …
      </div>
    );
  if (session && !session.authenticated) return <LoginView session={session} onDone={loadSession} />;
  if (route.view === 'druck') return <PrintView key={route.from + route.to} from={route.from} to={route.to} />;

  const showSide = !focus && (wide ? sideOpen : drawer);
  let view: ReactNode;
  switch (route.view) {
    case 'tag':
      view = <DayView key={route.date} date={route.date} block={route.block} focus={focus} onFocusMode={setFocus} />;
      break;
    case 'suche':
      view = <SearchView initial={route.q} />;
      break;
    case 'themen':
      view = <TopicsView tag={route.tag} />;
      break;
    case 'fragen':
      view = <MarkersView kind={route.kind} />;
      break;
    case 'uebersicht':
      view = <OverviewView date={route.date} />;
      break;
    case 'wiederholen':
      view = <ReviewView />;
      break;
    case 'einstellungen':
      view = (
        <SettingsView
          theme={theme}
          setTheme={setTheme}
          width={width}
          setWidth={setWidth}
          version={session?.version ?? ''}
          onHelp={() => setHelp(true)}
        />
      );
      break;
  }

  return (
    <ColorSchemeContext value={colorScheme}>
      <div className={`lp${showSide ? ' has-side' : ''}${focus ? ' is-focus' : ''}${!wide ? ' is-narrow' : ''}`}>
        {/* a button, not an anchor: '#lp-main' in the URL would be read as a route */}
        <button type="button" className="lp-skip" onClick={() => document.getElementById('lp-main')?.focus()}>
          Zum Inhalt springen
        </button>
        {(!wide || !sideOpen) && !focus && (
          <header className="lp-top">
            <button
              type="button"
              className="lp-iconbtn"
              onClick={toggleSide}
              aria-label="Menü öffnen"
              aria-expanded={showSide}
            >
              <Icon name="menu" />
            </button>
            <a className="lp-top__brand" href={dayHref(localToday())}>
              {APP_NAME}
            </a>
            <button
              type="button"
              className="lp-iconbtn"
              onClick={() => setPalette(true)}
              aria-label="Suchen und Befehle (Strg+K)"
            >
              <Icon name="search" />
            </button>
          </header>
        )}
        {showSide && (
          <>
            {!wide && <div className="lp-scrim" onClick={() => setDrawer(false)} aria-hidden="true" />}
            <Sidebar
              route={route}
              onClose={toggleSide}
              onSearch={() => setPalette(true)}
              onHelp={() => setHelp(true)}
              narrow={!wide}
              updateDot={updateDot}
            />
          </>
        )}
        <main id="lp-main" className="lp-main" tabIndex={-1}>
          {offlineStart && (
            <div className="lp-banner" data-tone="warn" role="status">
              Keine Verbindung zum Server. Du arbeitest mit dem Stand dieses Geräts; Änderungen werden nachgereicht.
            </div>
          )}
          {updateResult && route.view !== 'einstellungen' && (
            <div className="lp-banner" data-tone={updateResult.ok ? 'info' : 'warn'} role="status">
              <span>
                {updateResult.ok
                  ? `${updateResult.target === 'neu' ? 'Aktualisiert' : 'Zurückgesetzt'} auf ${updateResult.to}. Die Sicherung von vorher ist geprüft.`
                  : updateResult.message}
              </span>
              <a className="lp-btn lp-btn--small" href="#/einstellungen">
                {updateResult.ok ? 'Was ist neu?' : 'Details'}
              </a>
              <button type="button" className="lp-btn lp-btn--small lp-btn--ghost" onClick={dismissResult}>
                Schließen
              </button>
            </div>
          )}
          <ErrorBoundary
            at={location.hash}
            fallback={(retry) => <ErrorView key={openDay} date={openDay ?? undefined} onRetry={retry} />}
          >
            {view}
          </ErrorBoundary>
        </main>
        {palette && (
          <CommandPalette
            onClose={() => setPalette(false)}
            actions={{
              toggleSide,
              focus: () => setFocus((f) => !f),
              help: () => setHelp(true),
              theme: () => setTheme(colorScheme === 'dark' ? 'hell' : 'dunkel'),
              width: () => setWidth(width === 'standard' ? 'breit' : width === 'breit' ? 'voll' : 'standard'),
            }}
          />
        )}
        {help && <HelpDialog onClose={() => setHelp(false)} />}
      </div>
    </ColorSchemeContext>
  );
}
