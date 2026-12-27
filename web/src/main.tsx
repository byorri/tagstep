import { createRoot } from 'react-dom/client';
import '@fontsource/atkinson-hyperlegible-next/400.css';
import '@fontsource/atkinson-hyperlegible-next/600.css';
import '@fontsource/atkinson-hyperlegible-next/400-italic.css';
import '@fontsource/atkinson-hyperlegible-mono/400.css';
import '@blocknote/mantine/style.css';
import './styles/index.css';
import { App } from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { noteDisplayError } from './lib/displayErrors.ts';
import { openLinksInDefaultBrowser } from './lib/externalLinks.ts';
import { parseHash } from './lib/route.ts';
import { openDays } from './sync.ts';
import { ErrorView } from './views/ErrorView.tsx';

if (
  'serviceWorker' in navigator &&
  (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')
) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

// errors outside of drawing (a click, a promise) stop nothing, but belong in the bug report too
window.addEventListener('error', (e) => noteDisplayError(e.error));
window.addEventListener('unhandledrejection', (e) => noteDisplayError(e.reason));

// the browser shows its own "leave page?" prompt only when text would really be lost, also of a day already left
window.addEventListener('beforeunload', (e) => {
  if ([...openDays].some((d) => d.atRisk)) e.preventDefault();
});

openLinksInDefaultBrowser();

function WholeApp() {
  const route = parseHash(location.hash);
  return (
    <main className="lp-login">
      <ErrorView whole date={route.view === 'tag' ? route.date : undefined} onRetry={() => location.reload()} />
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root element');
createRoot(root).render(
  <ErrorBoundary fallback={() => <WholeApp />}>
    <App />
  </ErrorBoundary>,
);
