/**
 * Web-facing domain types.
 *
 * These now RE-EXPORT the shared contracts in `@cwy/config/contracts`, which are
 * the same declarations the API validates and responds with. Previously this file
 * was a hand-maintained mirror of the server's shapes, kept in sync by memory —
 * the exact arrangement that lets a client and a server drift apart silently.
 *
 * The `@/types` path is kept because ~60 components import from it.
 */
export type * from '@cwy/config/contracts';
