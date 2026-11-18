/**
 * Small shared adapters.
 *
 * Nothing here opens a connection at import time — Redis clients, BullMQ queues
 * and the S3 client are all created by lazy accessors. That rule is what lets
 * `@cwy/core` and the apps import these modules freely.
 */

export * from './redis';
export * from './cache';
export * from './jobs';
export * from './queue/index';
export * from './storage/index';
export * from './youtube';
export * from './mailHealth';
