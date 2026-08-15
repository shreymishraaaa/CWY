import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

/**
 * Tailwind 4 is a Vite plugin now rather than a PostCSS step, so there is no
 * `postcss.config.js` and no `tailwind.config.js` — the theme lives in
 * `src/styles/globals.css`.
 *
 * The dev proxy forwards `/api` to the API on :4000. Same-origin in development
 * matters more than it used to: the session is an HTTP-only cookie, and proxying
 * keeps it first-party without needing `SameSite=None`.
 */
export default defineConfig({
  clearScreen: false,
  plugins: [react(), tailwindcss()],
  // One consolidated .env at the repo root. Vite exposes only VITE_-prefixed
  // variables to the bundle, so server secrets in that file never reach the
  // browser.
  envDir: path.resolve(import.meta.dirname, '../..'),
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, 'src') },
  },
  server: {
    port: 3000,
    proxy: {
      // Both the application API and Better Auth's own routes.
      '/api': { target: 'http://localhost:4000', changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
