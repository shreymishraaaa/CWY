# ── Build ────────────────────────────────────────────────────────────────────
#
# The build context is the REPO ROOT, not apps/prototype. That is not a
# convention — it is required twice over: the prototype's pages are imported out
# of `../web/src` through a Vite alias, and the bare imports inside those files
# (`react`, `recharts`, …) resolve from `apps/web/node_modules`. So apps/web has
# to be present in the image, with its dependencies installed, even though
# nothing here imports the @cwy/web package.
#
# That is also why the install names two filters. `@cwy/prototype...` does not
# reach apps/web: the dependency is a path alias, invisible to pnpm.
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
# The prototype aliases this dependency-free shared module directly.
COPY packages/core/src/redaction.ts packages/core/src/redaction.ts
COPY apps/web apps/web
COPY apps/prototype apps/prototype

# No VITE_ build arguments. The prototype has no API to point at and no
# secrets to bake in — that is the whole idea.
RUN pnpm --filter @cwy/prototype build

# ── Runtime ──────────────────────────────────────────────────────────────────
FROM nginx:1.27-alpine AS runtime

COPY apps/prototype/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/prototype/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ >/dev/null || exit 1
