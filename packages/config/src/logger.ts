import winston from 'winston';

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
