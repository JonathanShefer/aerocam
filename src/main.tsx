import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { ErrorBoundary } from './ui/components/ErrorBoundary';
import '@fontsource-variable/dm-sans/index.css';
import '@fontsource-variable/space-grotesk/index.css';
import './ui/styles.css';
import { installConsoleRelay } from './devConsoleRelay';
import { INTRO_PATH, shouldShowIntro, startChoiceFrom } from './ui/startChoice';

const hot = import.meta.hot;
if (hot) installConsoleRelay((event, data) => hot.send(event, data));

const ENTERED_KEY = 'aerocam.entered';

function enteredThisSession(): boolean {
  try {
    return sessionStorage.getItem(ENTERED_KEY) === '1';
  } catch {
    return false;
  }
}

// The intro page lives outside the build (it uses reference media), so it only exists on the dev server.
if (import.meta.env.DEV && shouldShowIntro(location.search, enteredThisSession())) {
  location.replace(INTRO_PATH);
} else {
  const start = startChoiceFrom(location.search);
  if (start !== null) {
    try {
      sessionStorage.setItem(ENTERED_KEY, '1');
    } catch {
      // Private mode: the intro may show again next time, nothing else changes.
    }
    history.replaceState(null, '', location.pathname);
  }

  const root = document.getElementById('root');
  if (!root) throw new Error('Missing #root element');

  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        <App start={start} />
      </ErrorBoundary>
    </StrictMode>,
  );
}
