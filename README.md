# CWY

Compete With Yourself — an adaptive assessment and mastery platform for Indian
school students. **Scope: Grades 6 to 12, boards ICSE and CBSE.** A class is offered
once its syllabus is built in the curriculum console; the seeded syllabus covers
Mathematics for Grades 10 and 12.

```text
apps/
  api/      Express 5 + Better Auth + SSE   :4000
  worker/   BullMQ consumers                no port
  web/      React 19 + Vite + Tailwind 4    :3000
packages/
  config/     env, constants, contracts
  db/         Prisma schema + client
  core/       domain logic + src/ai
  utilities/  queue + storage adapters
docs/
  ARCHITECTURE.md  MIGRATION.md
AGENTS.md      conventions and load-bearing rules
```

## Quick start

```bash
brew install postgresql@16 redis && brew services start postgresql@16 && brew services start redis
createdb cwy
cp .env.example .env     # fill in the keys — include the platform super-admin pair
pnpm install
pnpm db:generate
pnpm db:deploy
pnpm db:seed
pnpm dev
```

Web on `:3000`, API on `:4000`, worker headless. There are no seeded accounts.
Sign in at `/staff` with the configured platform super admin, then create the school,
classrooms, staff and student roster. On a fresh database, rerun `pnpm db:seed`
after the first API boot to populate the first-party workspace’s curriculum selection.

## Checks

```bash
pnpm typecheck && pnpm test && pnpm lint
```
