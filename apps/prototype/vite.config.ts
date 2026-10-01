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
      // The parents' evening report, read from the child's own papers — with
      // pressure points and the overall band analysis, and a Print in place of
      // a PDF from an endpoint that no longer exists.
      {
        find: /^@\/pages\/PTMReportPage$/,
        replacement: path.join(here, 'pages/PTMReportPage.tsx'),
      },
      // Homework a teacher sent, where the child will see it: a banner on
      // Today (which wraps the product's page rather than copying it) and the
      // full list on Assigned papers.
      { find: /^@\/pages\/DashboardPage$/, replacement: path.join(here, 'pages/TodayPage.tsx') },
      {
        find: /^@\/pages\/AssignedPapersPage$/,
        replacement: path.join(here, 'pages/AssignedPapersPage.tsx'),
      },
      // Authoring for every teacher, into their own workspace's bank — the
      // product offers it in CWY's workspace only.
      {
        find: /^@\/pages\/AuthorQuestionPage$/,
        replacement: path.join(here, 'pages/AuthorQuestionPage.tsx'),
      },
      { find: /^@\/components\/AppShell$/, replacement: path.join(here, 'components/AppShell.tsx') },
      // My papers, wrapped: the new-paper form gains "From your content".
      {
        find: /^@\/pages\/TeacherPapersPage$/,
        replacement: path.join(here, 'pages/TeacherPapersPage.tsx'),
      },
      // The paper editor the client asked for: TEAM per question, a time and a
      // word limit the teacher sets, a maths preview, a concept tag that can be
      // re-read, and questions pulled from the bank. Same props, same flow.
      {
        find: /^@\/components\/teacher\/CustomPaperPanel$/,
        replacement: path.join(here, 'components/paper/PaperEditor.tsx'),
      },
      // A subjective question's reading window: the answer box opens, and the
      // Green/Purple timer starts, only once the teacher's countdown ends.
      {
        find: /^@\/components\/exam\/AnswerPanel$/,
        replacement: path.join(here, 'components/exam/AnswerPanel.tsx'),
      },
      // No SSE server to connect to; exam progress is simulated locally.
      { find: /^@\/hooks\/useExamEvents$/, replacement: path.join(here, 'mock/useExamEvents.ts') },
      // The product's redaction list, so the mock strips exactly what the API
      // strips. Only this one file: `@cwy/core`'s entry imports Prisma, which
      // a browser bundle cannot load, and `redaction.ts` imports nothing.
      {
        find: /^@cwy\/core\/redaction$/,
        replacement: path.resolve(import.meta.dirname, '../../packages/core/src/redaction.ts'),
      },
      { find: /^~\//, replacement: `${here}/` },
      { find: /^@\//, replacement: `${web}/` },
    ],
  },
  server: { port: 3100, strictPort: false },
  // No source maps: a deployed prototype is usually a public link, and the map
  // would ship the whole of apps/web's source with it.
  build: { outDir: 'dist', sourcemap: false },
});
