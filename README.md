# CWY

Compete With Yourself — an adaptive assessment and mastery platform for Indian
school students. **MVP scope: Grades 10 and 12, boards ICSE and CBSE only.**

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
  ARCHITECTURE.md  SETUP.md  MIGRATION.md  plan.md
AGENTS.md      conventions and load-bearing rules
PROGRESS.md    migration status
```

## Quick start

```bash
brew install postgresql@16 redis && brew services start postgresql@16 && brew services start redis
createdb cwy
cp .env.example .env     # fill in the keys — see docs/SETUP.md
pnpm install
pnpm db:deploy && pnpm seed
pnpm dev
```

Web on `:3000`, API on `:4000`, worker headless. Dev accounts and everything else
you need are in [docs/SETUP.md](docs/SETUP.md).

## Checks

```bash
pnpm typecheck && pnpm test && pnpm lint
```
