import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
// Styles: out/snifferWebview.css (Tailwind-generated) is loaded via <link>
// in the webview HTML produced by SnifferPanel. Do not import CSS here -
// esbuild would try to resolve Tailwind's @import at bundle time.

const rootEl = document.getElementById('root');
if (rootEl) {
  const root = createRoot(rootEl);
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
