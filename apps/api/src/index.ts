import { env, logger } from '@cwy/config';
import { createApp } from './app';
import { ensureBootstrapSuperAdmin } from './lib/bootstrapAdmin';

/**
 * Reconcile the environment-backed super admin BEFORE binding the port.
 *
 * Before the service reports ready, deliberately: if the configured email has
 * been taken over by another user, that is a configuration conflict an operator
 * must resolve, and serving traffic in that state would mean running with no
 * working platform access and no indication why.
 */
await ensureBootstrapSuperAdmin().catch((err: Error) => {
  logger.error('Bootstrap super admin reconciliation failed; refusing to start', {
    err: err.message,
  });
  process.exit(1);
});

const app = createApp();

const server = app.listen(env.API_PORT, () => {
  logger.info('CWY API listening', { port: env.API_PORT, env: env.NODE_ENV });
});

// Slightly above a typical 60s upstream idle timeout, so the proxy closes
// connections rather than us racing it.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const shutdown = (signal: string): void => {
  logger.info('Shutting down API', { signal });
  server.close(() => process.exit(0));
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
