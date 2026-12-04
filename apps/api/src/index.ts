import { env, logger } from '@cwy/config';
import { createApp } from './app';
import { ensureFirstPartyTenant } from '@cwy/core';
import { checkOpenRouterKey } from '@cwy/core/ai';
import { ensureBootstrapSuperAdmin } from './lib/bootstrapAdmin';
import { checkMailSender } from './lib/email';

await (async () => {
  const tenant = await ensureFirstPartyTenant();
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
  void checkMailSender();
  void checkOpenRouterKey();
});

server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const shutdown = (signal: string): void => {
  logger.info('Shutting down API', { signal });
  server.close(() => process.exit(0));
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
