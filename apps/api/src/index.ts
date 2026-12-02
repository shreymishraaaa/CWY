import { env, logger } from '@cwy/config';
import { createApp } from './app';
import { ensureFirstPartyTenant } from '@cwy/core';
import { checkOpenRouterKey } from '@cwy/core/ai';
import { ensureBootstrapSuperAdmin } from './lib/bootstrapAdmin';
import { checkMailSender } from './lib/email';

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
  /*
   * Log the STATUS, not just the id.
   *
   * `ensureFirstPartyTenant` upserts with `update: {}` so it never clobbers an
   * edited name or branding — which means a row that already exists comes back
   * untouched whatever its status. A SUSPENDED or ARCHIVED first-party tenant is
   * invisible to `findTenantBySlug`, so every root-domain surface 404s while this
   * line still says "ready" and the health check still passes. Restarting cannot
   * fix it, so the state has to be shouted about rather than inferred.
   *
   * Reactivating automatically would be wrong: suspending the first-party
   * workspace is a deliberate act, and a boot that silently undid it would make
   * the switch useless.
   */
  logger.info('First-party workspace ready', {
    tenantId: tenant.id,
    slug: tenant.slug,
    type: tenant.type,
    status: tenant.status,
  });
  if (tenant.status !== 'ACTIVE') {
    logger.error(
      `First-party workspace is ${tenant.status}, not ACTIVE. The root domain and every ` +
        'platform surface will return 404 until it is reactivated. This is data, not ' +
        'configuration: restarting will not change it.',
      { tenantId: tenant.id },
    );
  }
  await ensureBootstrapSuperAdmin();
})().catch((err: Error) => {
  logger.error('Startup reconciliation failed; refusing to start', { err: err.message });
  process.exit(1);
});

const app = createApp();

const server = app.listen(env.API_PORT, () => {
  logger.info('CWY API listening', { port: env.API_PORT, env: env.NODE_ENV });
  // After binding, and never awaited: a mail or AI-key misconfiguration is
  // worth a loud log line, not a refusal to serve.
  void checkMailSender();
  void checkOpenRouterKey();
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
