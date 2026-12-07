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

export function createApp(): Express {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(securityHeaders);

  app.use(
    cors({
      origin: env.BETTER_AUTH_TRUSTED_ORIGINS,
      credentials: true,
      exposedHeaders: ['RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'Retry-After'],
    }),
  );

  app.all('/api/auth/admin/*splat', (_req, res) => {
    fail(res, 404, 'Not found');
  });

  app.all('/api/auth/*splat', toNodeHandler(auth));

  app.use(express.json({ limit: '1mb' }));

  app.get('/', (req, res) => {
    const error = typeof req.query.error === 'string' ? req.query.error : undefined;
    const destination = new URL(error ? '/email-verification' : '/', env.WEB_ORIGIN);

    if (error) destination.searchParams.set('error', error);
    res.redirect(302, destination.toString());
  });

  app.get('/health', (_req, res) => {
    ok(res, { status: 'ok' });
  });

  app.use('/api/v1', rateLimit({ windowMs: 60_000, max: 240, label: 'global' }));

  app.use('/api/v1', resolveTenant);

  app.use('/api/v1', tenantAuthRouter);

  app.use('/api/v1/platform/papers', platformPapersRouter);
  app.use('/api/v1/platform/handwriting', platformHandwritingRouter);
  app.use('/api/v1/platform', platformRouter);
  app.use('/api/v1/tenant-admin', classBooksRouter);
  app.use('/api/v1/tenant-admin', tenantAdminRouter);
  app.use('/api/v1/curriculum', curriculumRouter);

  app.use('/api/v1/events', eventsRouter);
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
  app.use('/api/v1', questionsRouter);
  app.use('/api/v1', examRouter);

  app.use((_req, res) => {
    fail(res, 404, 'Not found.');
  });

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
