FROM node:22-alpine AS build
WORKDIR /app

RUN corepack enable

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/config/package.json packages/config/
COPY apps/web/package.json apps/web/
COPY apps/prototype/package.json apps/prototype/
RUN pnpm install --frozen-lockfile --filter @cwy/prototype... --filter @cwy/web...

COPY tsconfig.base.json ./
COPY packages/config packages/config
COPY packages/core/src/redaction.ts packages/core/src/redaction.ts
COPY apps/web apps/web
COPY apps/prototype apps/prototype

RUN pnpm --filter @cwy/prototype build

FROM nginx:1.27-alpine AS runtime

COPY apps/prototype/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/prototype/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ >/dev/null || exit 1
