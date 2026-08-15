import winston from 'winston';

/**
 * Structured JSON logger. Stack traces are captured here for server-side
 * diagnostics but are NEVER forwarded to an HTTP client — the API's error
 * handler always responds with a generic message.
 */
export function createLogger(service: string): winston.Logger {
  return winston.createLogger({
    level: process.env.LOG_LEVEL ?? 'info',
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.errors({ stack: true }),
      winston.format.json(),
    ),
    defaultMeta: { service },
    transports: [new winston.transports.Console()],
  });
}

export const logger = createLogger('cwy');

export type Logger = winston.Logger;
