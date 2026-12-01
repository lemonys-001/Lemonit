import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import '@fontsource-variable/inter';
import './styles/app.css';

// Register the service worker for full offline use + installability on the web.
// In the native (Capacitor/APK) shell the assets are already bundled locally, so
// a service worker is unnecessary and could serve stale files after an APK
// update — skip it there.
const isNative = !!(window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();
if (!isNative) {
  registerSW({
    immediate: true,
    onOfflineReady() {
      console.info('[lemonit] App ready to work offline.');
    },
  });
} else {
  // Clean up any service worker left over from a previous web visit in this WebView.
  navigator.serviceWorker?.getRegistrations?.().then((regs) => regs.forEach((r) => r.unregister())).catch(() => undefined);
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
