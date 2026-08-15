import { env, logger } from '@cwy/config';
import { createApp } from './app';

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
