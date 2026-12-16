import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// Surface errors instead of silently swallowing them. Without this, a failed
// Tauri invoke, a rejected promise, or a crashing render leaves the app on a
// blank white screen with no error dialog and no console the user sees.
// NOTE: console.error only — window.alert() is synchronous and would block the
// main thread, freezing the app before React can mount.
window.addEventListener(
  "error",
  (event: ErrorEvent) => {
    console.error("Uncaught error:", event.error);
  },
);
window.addEventListener(
  "unhandledrejection",
  (event: PromiseRejectionEvent) => {
    console.error("Unhandled rejection:", event.reason);
  },
);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
