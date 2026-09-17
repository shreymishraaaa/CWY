import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import type { Plugin } from 'vite';

/**
 * Swallow the "upload".
 *
 * The mock presign hands back a URL under this prefix, so the client's real PUT
 * — progress events and all — completes against the dev server instead of S3.
 */
function uploadSink(): Plugin {
  return {
    name: 'prototype-upload-sink',
    configureServer(server) {
      server.middlewares.use('/__prototype-upload', (_req, res) => {
        res.statusCode = 200;
        res.end();
      });
    },
  };
}

const web = path.resolve(import.meta.dirname, '../web/src');
const here = path.resolve(import.meta.dirname, 'src');

/**
 * The clickable prototype.
 *
 * It does not copy `apps/web` — it MOUNTS it. Every page, shell and component is
 * imported straight from `../web/src` through the `@` alias, and only the few
 * modules that talk to the outside world are shadowed by a mock of the same
 * shape. That is the whole design: a screen cannot drift from the product,
 * because it is literally the product's screen with a fake network underneath.
 *
 * Alias order matters — Vite matches in sequence, so every exact-module
 * override has to precede the catch-all `@` prefix.
 */
export default defineConfig({
  clearScreen: false,
  plugins: [react(), tailwindcss(), uploadSink()],
  publicDir: path.resolve(import.meta.dirname, '../web/public'),
  resolve: {
    alias: [
      // The fake network: an in-memory API over mock data.
      { find: /^@\/lib\/api$/, replacement: path.join(here, 'mock/api.ts') },
      // The fake session: a persona chosen from a menu, held in localStorage.
      { find: /^@\/lib\/authClient$/, replacement: path.join(here, 'mock/authClient.ts') },
      { find: /^@\/lib\/apiOrigin$/, replacement: path.join(here, 'mock/apiOrigin.ts') },
      // "Log in" is a persona picker rather than a credentials form.
      { find: /^@\/pages\/LoginPage$/, replacement: path.join(here, 'pages/PersonaLoginPage.tsx') },
      // One report, not five tabs: every submitted paper lands on the mastery
      // sheet, and the tabbed report is unreachable here.
      {
        find: /^@\/pages\/ReportPage$/,
        replacement: path.join(here, 'pages/MasterySheetReportPage.tsx'),
      },
      // Progress is a sheet browser here, not a second set of charts.
      {
        find: /^@\/pages\/ProgressDashboardPage$/,
        replacement: path.join(here, 'pages/ProgressSheetPage.tsx'),
      },
      // The teacher console's analytics route is the two action plans — the
      // class sheet and the student sheet — rather than seven charts of the
      // same paper.
      {
        find: /^@\/pages\/TeacherAnalyticsPage$/,
        replacement: path.join(here, 'pages/TeacherActionPlansPage.tsx'),
      },
      // No SSE server to connect to; exam progress is simulated locally.
      { find: /^@\/hooks\/useExamEvents$/, replacement: path.join(here, 'mock/useExamEvents.ts') },
      { find: /^~\//, replacement: `${here}/` },
      { find: /^@\//, replacement: `${web}/` },
    ],
  },
  server: { port: 3100, strictPort: false },
  // No source maps: a deployed prototype is usually a public link, and the map
  // would ship the whole of apps/web's source with it.
  build: { outDir: 'dist', sourcemap: false },
});
