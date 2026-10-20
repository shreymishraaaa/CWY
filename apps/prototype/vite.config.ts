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

/** A tutor turn as the client sends it — the product's `tutorSessionBody` caps. */
interface TutorTurnIn {
  role: 'student' | 'tutor';
  message: string;
}

const MAX_TURNS = 8;
const MAX_TURN_CHARS = 1_000;
/** A spend cap for the whole dev server, per day — the product's is per student. */
const TUTOR_TURNS_PER_DAY = 300;

/**
 * The Pink-card AI Tutor — the real one, on OpenAI.
 *
 * The prototype has no API server, so this dev-server endpoint stands in for
 * `POST /tutor/session` in `apps/api`. It runs the product's own
 * `tutorReply()` from `packages/core/src/ai/tutor.ts` — the same Socratic
 * prompt, the same two guardrail layers, the same OpenAI call (and the same
 * Gemini fallback when OpenAI has no key or credit) — loaded through
 * Vite so its TypeScript runs as-is. The browser never sees the key: it lives
 * in the repo-root `.env` as `OPENAI_API_KEY`, which `@cwy/config` reads here,
 * on the server.
 *
 * The mock route (`mock/handlers.ts`, `POST /tutor/session`) does the gating —
 * the card must be the caller's own Pink card — and sends the question's
 * display text only, never its answer key, exactly as the product route does.
 *
 * Dev server only (`pnpm --filter @cwy/prototype dev`). A static build has no
 * server, and the tutor says so rather than pretending.
 */
function pinkTutor(): Plugin {
  let day = '';
  let turnsToday = 0;
  return {
    name: 'prototype-pink-tutor',
    configureServer(server) {
      server.middlewares.use('/__prototype-ai/tutor', async (req, res) => {
        const reply = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(body));
        };
        if (req.method !== 'POST') return reply(405, { error: 'POST only.' });

        let input: {
          board?: unknown;
          grade?: unknown;
          history?: unknown;
          question?: {
            prompt?: unknown;
            options?: unknown;
            topicName?: unknown;
            subtopicName?: unknown;
          };
        };
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(chunk as Buffer);
          input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        } catch {
          return reply(400, { error: 'The tutor could not read that message.' });
        }

        const history: TutorTurnIn[] = Array.isArray(input.history)
          ? input.history
              .filter(
                (t): t is TutorTurnIn =>
                  !!t &&
                  (t.role === 'student' || t.role === 'tutor') &&
                  typeof t.message === 'string' &&
                  t.message.trim().length > 0,
              )
              .slice(-MAX_TURNS)
              .map((t) => ({ role: t.role, message: t.message.slice(0, MAX_TURN_CHARS) }))
          : [];
        const q = input.question ?? {};
        if (
          history.at(-1)?.role !== 'student' ||
          typeof input.board !== 'string' ||
          typeof input.grade !== 'string' ||
          typeof q.prompt !== 'string'
        ) {
          return reply(400, { error: 'Ask the tutor a question first.' });
        }

        const today = new Date().toISOString().slice(0, 10);
        if (today !== day) {
          day = today;
          turnsToday = 0;
        }
        if (turnsToday >= TUTOR_TURNS_PER_DAY) {
          return reply(429, { error: "Today's AI Tutor limit is used up. It resets tomorrow." });
        }
        turnsToday += 1;

        try {
          // Loaded per request (Vite caches it) so a config error reads as a
          // tutor error, not as a dev server that will not start.
          const tutor = await server.ssrLoadModule(
            path.resolve(import.meta.dirname, '../../packages/core/src/ai/tutor.ts'),
          );
          const result = await tutor.tutorReply({
            history,
            board: input.board,
            grade: input.grade,
            question: {
              prompt: q.prompt,
              options: Array.isArray(q.options) ? q.options.map(String) : null,
              topicName: typeof q.topicName === 'string' ? q.topicName : '',
              subtopicName: typeof q.subtopicName === 'string' ? q.subtopicName : '',
            },
          });
          return reply(200, result);
        } catch (err) {
          // A turn that got no answer does not count against the cap.
          turnsToday -= 1;
          const name = err instanceof Error ? err.name : '';
          const message = err instanceof Error ? err.message : String(err);
          server.config.logger.error(`[pink-tutor] ${name}: ${message}`);
          // The tutor falls back to Gemini when OpenAI has no key or no credit,
          // so these surface only when NEITHER provider can answer.
          if (name === 'OpenAiNotConfigured' || name === 'GeminiNotConfigured') {
            return reply(503, {
              error:
                'The AI Tutor is not set up: add OPENAI_API_KEY (or GEMINI_API_KEY) to the .env at the repo root, then restart the prototype.',
            });
          }
          if (name === 'OpenAiQuotaExhausted' || name === 'GeminiQuotaExhausted') {
            return reply(503, {
              error: 'The AI Tutor is unavailable: the AI account has no credit left.',
            });
          }
          if (message.startsWith('Invalid environment configuration')) {
            return reply(503, {
              error: 'The AI Tutor cannot start: the repo-root .env is missing settings.',
            });
          }
          return reply(502, {
            error:
              'The AI Tutor is unavailable right now. Try the theory note or Scaffold Mode instead.',
          });
        }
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
  plugins: [react(), tailwindcss(), uploadSink(), pinkTutor()],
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
      // Authoring for every teacher, into their own workspace's bank — the
      // product offers it in CWY's workspace only.
      {
        find: /^@\/pages\/AuthorQuestionPage$/,
        replacement: path.join(here, 'pages/AuthorQuestionPage.tsx'),
      },
      { find: /^@\/components\/AppShell$/, replacement: path.join(here, 'components/AppShell.tsx') },
      // The student's bell gains a "New" list — a paper a teacher has set —
      // that clears once it has been opened.
      {
        find: /^@\/components\/dashboard\/NotificationBadge$/,
        replacement: path.join(here, 'components/NotificationBadge.tsx'),
      },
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
