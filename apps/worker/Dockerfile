# ── Build ────────────────────────────────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app

RUN corepack enable

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/config/package.json packages/config/
COPY packages/db/package.json packages/db/
COPY packages/utilities/package.json packages/utilities/
COPY packages/core/package.json packages/core/
COPY apps/worker/package.json apps/worker/
RUN pnpm install --frozen-lockfile --filter @cwy/worker...

COPY tsconfig.base.json ./
COPY packages packages
COPY apps/worker apps/worker

RUN pnpm --filter @cwy/worker build

# Order is load-bearing: prune BEFORE generate. `@prisma/client` resolves in the
# pnpm store under a path whose hash encodes its peers — including `prisma` and
# `typescript`, both dev dependencies. Pruning them re-resolves that path, so a
# client generated earlier is orphaned and the container dies on its first query
# with "@prisma/client did not initialize yet". Generating afterwards pins the
# client to the tree that actually ships.
RUN npm install -g prisma@6.19.3
RUN pnpm prune --prod
RUN prisma generate --schema packages/db/prisma/schema.prisma

# ── Runtime ──────────────────────────────────────────────────────────────────
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production
RUN addgroup -S cwy && adduser -S cwy -G cwy

COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/db/node_modules packages/db/node_modules
COPY --from=build /app/apps/worker/dist apps/worker/dist
COPY --from=build /app/apps/worker/node_modules apps/worker/node_modules

USER cwy

# No EXPOSE and no healthcheck: the worker listens on nothing and accepts no
# product traffic. Liveness is judged by the orchestrator on the process itself.
# No Chromium layer either — the headless PDF renderer was retired, which is what
# keeps this image small.
CMD ["node", "apps/worker/dist/index.js"]
