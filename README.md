# CWY New

Turborepo shell for the next CWY architecture. No application code has been migrated yet.

## Structure

```text
apps/
  api/
  worker/
  web/
packages/
  core/src/ai/
  db/prisma/
  config/src/contracts/
  utilities/src/queue/
  utilities/src/storage/
docs/
  ARCHITECTURE.md
  MIGRATION.md
```

Install workspace tooling with `pnpm install`. App commands and Docker runtime stages remain intentionally empty until migration begins.

Reserved local ports after application code is migrated:

- Web: `3000`
- API: `4000`
- Worker: no listening port; it consumes BullMQ jobs from Redis

At present, `pnpm dev` completes with “no tasks executed” because this repository intentionally contains no runnable application code.
