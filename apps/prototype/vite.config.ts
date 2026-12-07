import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import type { Plugin } from 'vite';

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

interface TutorTurnIn {
  role: 'student' | 'tutor';
  message: string;
}

const MAX_TURNS = 8;
const MAX_TURN_CHARS = 1_000;
const TUTOR_TURNS_PER_DAY = 300;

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
          turnsToday -= 1;
          const name = err instanceof Error ? err.name : '';
          const message = err instanceof Error ? err.message : String(err);
          server.config.logger.error(`[pink-tutor] ${name}: ${message}`);
          if (name === 'OpenRouterNotConfigured') {
            return reply(503, {
              error:
                'The AI Tutor is not set up: add OPENROUTER_API_KEY to the .env at the repo root, then restart the prototype.',
            });
          }
          if (name === 'OpenRouterQuotaExhausted') {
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

export default defineConfig({
  clearScreen: false,
  plugins: [react(), tailwindcss(), uploadSink(), pinkTutor()],
  publicDir: path.resolve(import.meta.dirname, '../web/public'),
  resolve: {
    alias: [
      { find: /^@\/lib\/api$/, replacement: path.join(here, 'mock/api.ts') },
      { find: /^@\/lib\/authClient$/, replacement: path.join(here, 'mock/authClient.ts') },
      { find: /^@\/lib\/apiOrigin$/, replacement: path.join(here, 'mock/apiOrigin.ts') },
      { find: /^@\/pages\/LoginPage$/, replacement: path.join(here, 'pages/PersonaLoginPage.tsx') },
      {
        find: /^@\/pages\/ReportPage$/,
        replacement: path.join(here, 'pages/MasterySheetReportPage.tsx'),
      },
      {
        find: /^@\/pages\/ProgressDashboardPage$/,
        replacement: path.join(here, 'pages/ProgressSheetPage.tsx'),
      },
      {
        find: /^@\/pages\/TeacherAnalyticsPage$/,
        replacement: path.join(here, 'pages/TeacherActionPlansPage.tsx'),
      },
      {
        find: /^@\/pages\/PTMReportPage$/,
        replacement: path.join(here, 'pages/PTMReportPage.tsx'),
      },
      {
        find: /^@\/pages\/AuthorQuestionPage$/,
        replacement: path.join(here, 'pages/AuthorQuestionPage.tsx'),
      },
      {
        find: /^@\/components\/AppShell$/,
        replacement: path.join(here, 'components/AppShell.tsx'),
      },
      {
        find: /^@\/components\/dashboard\/NotificationBadge$/,
        replacement: path.join(here, 'components/NotificationBadge.tsx'),
      },
      {
        find: /^@\/pages\/TeacherPapersPage$/,
        replacement: path.join(here, 'pages/TeacherPapersPage.tsx'),
      },
      {
        find: /^@\/components\/teacher\/CustomPaperPanel$/,
        replacement: path.join(here, 'components/paper/PaperEditor.tsx'),
      },
      { find: /^@\/hooks\/useExamEvents$/, replacement: path.join(here, 'mock/useExamEvents.ts') },
      {
        find: /^@cwy\/core\/redaction$/,
        replacement: path.resolve(import.meta.dirname, '../../packages/core/src/redaction.ts'),
      },
      { find: /^~\//, replacement: `${here}/` },
      { find: /^@\//, replacement: `${web}/` },
    ],
  },
  server: { port: 3100, strictPort: false },
  build: { outDir: 'dist', sourcemap: false },
});
