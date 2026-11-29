import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import '@fontsource-variable/inter';
import './styles/app.css';

// Register the service worker for full offline use + installability.
registerSW({
  immediate: true,
  onOfflineReady() {
    console.info('[lemonit] App ready to work offline.');
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
