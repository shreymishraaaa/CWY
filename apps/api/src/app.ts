import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { toNodeHandler } from 'better-auth/node';
import { env, logger } from '@cwy/config';
import { auth } from './auth';
import { fail, ok } from './lib/envelope';
import { securityHeaders } from './middleware/securityHeaders';
import { rateLimit } from './middleware/rateLimit';
import { resolveTenant } from './middleware/tenant';
import { tenantAuthRouter } from './routes/tenantAuth';
import { platformRouter } from './routes/platform';
import { platformPapersRouter } from './routes/platformPapers';
import { platformHandwritingRouter } from './routes/platformHandwriting';
import { tenantAdminRouter } from './routes/tenantAdmin';
import { classBooksRouter, studentBooksRouter } from './routes/books';
import { curriculumRouter } from './routes/curriculum';
import { eventsRouter } from './routes/events';
import { profileRouter } from './routes/profile';
import { gardenRouter } from './routes/garden';
import { questionsRouter } from './routes/questions';
import { examRouter } from './routes/exam';
import { jobsRouter } from './routes/jobs';
import { uploadsRouter } from './routes/uploads';
import { contentRouter } from './routes/content';
import { teacherRouter } from './routes/teacher';
import { dashboardRouter } from './routes/dashboard';
import { practiceRouter } from './routes/practice';
import { questionBankRouter } from './routes/questionBank';
import { scaffoldRouter } from './routes/scaffold';
import { drillsRouter } from './routes/drills';
import { diagnosticRouter } from './routes/diagnostic';
import { challengeRouter } from './routes/challenge';
import { doubtRouter } from './routes/doubt';
import { tutorRouter } from './routes/tutor';
import { videosRouter } from './routes/videos';
import { reportsRouter, studentReportsRouter } from './routes/reports';

/**
 * The Express app with no listener attached, so tests can drive it with supertest
 * without binding a port.
 *
 * Middleware order is load-bearing and the comments say why. Two structural
 * changes from the pre-migration app:
 *
 * 1. **CORS is explicit.** The old app had none at all — nginx and CloudFront
 *    supplied it. With web on :3000 and the API on :4000, it is mandatory, and it
 *    must allow credentials for the session cookie.
 * 2. **Each router owns its prefix.** Previously twelve routers mounted on a bare
 *    shared `/api/v1` and each applied `requireAuth` itself, so any unknown
 *    `/api/v1/*` path answered 401 instead of 404 — which makes a typo in a client
 *    URL look like an auth bug.
 */
export function createApp(): Express {
  const app = express();

  // Trust the first proxy hop so `req.ip` is the client, not the load balancer —
  // the rate limiter buckets on it.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(securityHeaders);

  app.use(
    cors({
      origin: env.BETTER_AUTH_TRUSTED_ORIGINS,
      // Required: the session travels as an HTTP-only cookie.
      credentials: true,
      exposedHeaders: ['RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'Retry-After'],
    }),
  );

  // The admin plugin's HTTP endpoints are closed to the network. Nothing calls
  // them over HTTP — the server uses `auth.api.*` in-process, which this does
  // not touch — and left open they bypass the app's capability rules: a
  // PLATFORM_ADMIN could write `platformRole` on themselves through
  // `admin/update-user` (the plugin's `role` is remapped onto that column), and
  // `impersonate-user` / `set-user-password` would enter any school with no
  // SUPPORT_ACCESS audit row.
  app.all('/api/auth/admin/*splat', (_req, res) => {
    fail(res, 404, 'Not found');
  });

  // Better Auth mounts BEFORE the JSON body parser: it consumes the raw request
  // itself, and a parsed body would leave it with an already-drained stream.
  app.all('/api/auth/*splat', toNodeHandler(auth));

  // 1 MB is ample now that no file bytes pass through the API. The old limit was
  // 15 MB purely to accommodate base64-encoded PDF uploads, which are gone.
  app.use(express.json({ limit: '1mb' }));

  // Verification emails created before the web callback was made explicit use
  // callbackURL="/". Better Auth resolves that against the API origin, so keep
  // those already-delivered links useful instead of exposing the API's JSON 404.
  app.get('/', (req, res) => {
    const error = typeof req.query.error === 'string' ? req.query.error : undefined;
    const destination = new URL(error ? '/email-verification' : '/', env.WEB_ORIGIN);

    if (error) destination.searchParams.set('error', error);
    res.redirect(302, destination.toString());
  });

  app.get('/health', (_req, res) => {
    ok(res, { status: 'ok' });
  });

  // A global ceiling beneath the per-route limits, so an unauthenticated flood
  // cannot reach the routers at all.
  app.use('/api/v1', rateLimit({ windowMs: 60_000, max: 240, label: 'global' }));

  // Tenant resolution runs ONCE, ahead of every router, so no route can forget
  // it and none can implement its own variant. It only attaches `req.tenant`;
  // the membership and capability checks are per-route, because a platform
  // endpoint legitimately has no tenant while a student endpoint must have one.
  app.use('/api/v1', resolveTenant);

  // Mounted first: tenant resolution and school sign-in must be reachable
  // before a caller has any membership at all.
  app.use('/api/v1', tenantAuthRouter);

  // Platform administration. Deliberately NOT tenant-scoped: managing tenants
  // is not an action inside one.
  // Past papers for every school. Ahead of the platform router so its own
  // guard (`manage:curriculum`) is the one that answers for this prefix.
  app.use('/api/v1/platform/papers', platformPapersRouter);
  // The super admin's handwriting reader, ahead of the platform router for the
  // same reason: its own guard answers for its prefix.
  app.use('/api/v1/platform/handwriting', platformHandwritingRouter);
  app.use('/api/v1/platform', platformRouter);
  // School administration, inside the resolved tenant. Class books first: their
  // guards are per route, so every other path falls straight through to the
  // school console router (whose `router.use` guard would otherwise run twice).
  app.use('/api/v1/tenant-admin', classBooksRouter);
  app.use('/api/v1/tenant-admin', tenantAdminRouter);
  app.use('/api/v1/curriculum', curriculumRouter);

  app.use('/api/v1/events', eventsRouter);
  // A student's class books — ahead of the profile router, which owns `/me`.
  app.use('/api/v1/me/books', studentBooksRouter);
  app.use('/api/v1/me', profileRouter);
  app.use('/api/v1/garden', gardenRouter);
  app.use('/api/v1/uploads', uploadsRouter);
  app.use('/api/v1/jobs', jobsRouter);
  app.use('/api/v1/admin', contentRouter);
  app.use('/api/v1/teacher', teacherRouter);
  app.use('/api/v1/dashboard', dashboardRouter);
  app.use('/api/v1/practice', practiceRouter);
  app.use('/api/v1/question-bank', questionBankRouter);
  app.use('/api/v1/scaffold', scaffoldRouter);
  app.use('/api/v1/drills', drillsRouter);
  app.use('/api/v1/diagnostic', diagnosticRouter);
  app.use('/api/v1/challenge', challengeRouter);
  app.use('/api/v1/doubt', doubtRouter);
  app.use('/api/v1/tutor', tutorRouter);
  app.use('/api/v1/videos', videosRouter);
  app.use('/api/v1/reports', reportsRouter);
  app.use('/api/v1/students', studentReportsRouter);
  // Mounted last among the /api/v1 routers: these own several top-level paths
  // (/subjects, /topics, /questions, /papers, /student-papers) rather than one
  // prefix, so a narrower router must get the chance to match first.
  app.use('/api/v1', questionsRouter);
  app.use('/api/v1', examRouter);

  app.use((_req, res) => {
    fail(res, 404, 'Not found.');
  });

  // Central error handler. Logs the detail, returns none: a stack trace or an
  // internal message must never reach a client.
  app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
    logger.error('Unhandled request error', {
      err: err.message,
      stack: err.stack,
      path: req.path,
      method: req.method,
    });
    if (res.headersSent) return;
    fail(res, 500, 'Internal server error.');
  });

  return app;
}
