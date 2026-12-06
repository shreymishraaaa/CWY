FROM node:22-alpine AS build
WORKDIR /app

RUN corepack enable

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

RUN npm install -g prisma@6.19.3
RUN pnpm prune --prod
RUN prisma generate --schema packages/db/prisma/schema.prisma

FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production
RUN addgroup -S cwy && adduser -S cwy -G cwy

RUN npm install -g prisma@6.19.3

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
