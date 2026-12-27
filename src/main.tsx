import './polyfills.ts';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';
import { isAndroidDevice, isLegacyBrowser, isSmartTvBrowser } from './utils/compat.ts';

try {
  const rootEl = document.documentElement;
  if (isSmartTvBrowser()) rootEl.classList.add('is-tv-browser');
  if (isAndroidDevice()) rootEl.classList.add('is-android-device');
  if (isLegacyBrowser()) rootEl.classList.add('is-legacy-browser');
} catch {
  // ignore
}

const mountNode = document.getElementById('root');
if (mountNode) {
  createRoot(mountNode).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

