# ── Build ────────────────────────────────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app

RUN corepack enable

# Copy only what the install needs first, so a source-only change does not
# invalidate the dependency layer.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/config/package.json packages/config/
COPY packages/db/package.json packages/db/
COPY packages/utilities/package.json packages/utilities/
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @cwy/api...

COPY tsconfig.base.json ./
COPY packages packages
COPY apps/api apps/api

RUN pnpm --filter @cwy/api build

# Drop dev dependencies from the tree we are about to copy forward.
#
# Order is load-bearing: prune BEFORE generate. `@prisma/client` resolves in the
# pnpm store under a path whose hash encodes its peers — including `prisma` and
# `typescript`, both dev dependencies. Pruning them re-resolves that path, so a
# client generated earlier is orphaned and the container dies on its first query
# with "@prisma/client did not initialize yet". Generating afterwards pins the
# client to the tree that actually ships.
#
# The CLI is installed globally because the prune removes the workspace's own
# copy along with every other dev dependency.
RUN npm install -g prisma@6.19.3
RUN pnpm prune --prod
RUN prisma generate --schema packages/db/prisma/schema.prisma

# ── Runtime ──────────────────────────────────────────────────────────────────
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production
RUN addgroup -S cwy && adduser -S cwy -G cwy

# The API image is what runs `prisma migrate deploy` as a pre-deployment step,
# so it needs the CLI and the migration history — the bundle carries neither.
RUN npm install -g prisma@6.19.3

# The bundle is self-contained apart from Prisma, whose query engine is a native
# binary that cannot be bundled — hence node_modules comes along.
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/db/node_modules packages/db/node_modules
COPY --from=build /app/packages/db/prisma packages/db/prisma
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/api/node_modules apps/api/node_modules

USER cwy
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/api/dist/index.js"]
