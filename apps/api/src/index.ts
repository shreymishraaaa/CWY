import { env, logger } from '@cwy/config';
import { createApp } from './app';
import { ensureFirstPartyTenant } from '@cwy/core';
import { ensureBootstrapSuperAdmin } from './lib/bootstrapAdmin';

/**
 * Reconcile the two singletons this installation cannot run without, BEFORE
 * binding the port.
 *
 * Both are idempotent, so every boot is safe, and both must exist before the
 * first request:
 *
 *   - the first-party workspace, or the root domain resolves to nothing and
 *     every request fails;
 *   - the environment-backed super admin, or nobody can reach /admin to create
 *     the first school.
 *
 * Failing here rather than after binding is deliberate: a configuration
 * conflict (say, the configured admin email already belongs to someone else)
 * should stop the deploy, not serve traffic in a state nobody can administer.
 */
await (async () => {
  const tenant = await ensureFirstPartyTenant();
  logger.info('First-party workspace ready', { tenantId: tenant.id, slug: tenant.slug });
  await ensureBootstrapSuperAdmin();
})().catch((err: Error) => {
  logger.error('Startup reconciliation failed; refusing to start', { err: err.message });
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
