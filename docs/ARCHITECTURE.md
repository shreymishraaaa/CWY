# CWY Architecture

A TypeScript monorepo with three independently deployable applications over four
shared packages.

```text
Web (React 19 / Vite)  ─┐
future mobile          ─┤
                        ▼
      apps/api · Express 5 + Better Auth + SSE
                        │
                        ├──► PostgreSQL 16   system of record
                        ├──► Redis 7         rate limits, caches, pub/sub
                        └──► presigned S3 URLs ──► direct client upload/download
                        │
                        └──► BullMQ / Redis ──► apps/worker
                                                 ├──► Gemini  grading · OCR · doubt · tutor · paper solve
                                                 ├──► Resend  notification email
                                                 └──► PostgreSQL / S3
```

SSE is the live progress channel. PostgreSQL stores authoritative job status, so
if SSE is unavailable or keeps disconnecting, clients fall back to bounded polling
of `GET /api/v1/jobs/:jobId` — which reads the same rows.

Reserved local ports: web `3000`, API `4000`. The worker listens on nothing.

## Applications

| Path | Role |
|---|---|
| `apps/api` | HTTP API, Better Auth, authorization, synchronous domain work, interactive AI (doubt, tutor), BullMQ producers, SSE endpoints. 18 routers, 91 endpoints. |
| `apps/worker` | BullMQ consumers: grading, report generation, paper extraction, notifications, study plans. No port, no product traffic. |
| `apps/web` | React 19 / Vite 8 / Tailwind 4 browser client. A future mobile client consumes the same contracts. |

## Packages

| Path | Contents |
|---|---|
| `packages/config` | Env validation (Zod, fail-fast at boot), MVP constants, IST/ISO date helpers, the logger, and the shared API + job contracts under `src/contracts`. |
| `packages/db` | Prisma schema, migrations and the shared client. |
| `packages/core` | Framework-independent domain logic. `src/ai` holds the Gemini provider, prompts, guardrails, grading orchestration and OCR. |
| `packages/utilities` | Small shared adapters: `queue` (BullMQ names, payloads, producers), `storage` (S3 presigning and object keys), plus Redis, caches and job-status helpers. |

Dependency order is `config → db → utilities → core → apps`, and nothing else.

**Packages must not start a server or open a socket at import time.** Redis
connections, BullMQ queues and the S3 client are all lazy accessors. The
pre-migration code violated this, and the cost was visible: a route file
duplicated a helper rather than importing it, purely to avoid dragging a queue
construction along with it.

The browser imports `@cwy/config/contracts`, **never** `@cwy/config` — the root
entry reads `env` and would pull secrets and Node built-ins into the bundle.

## Authentication and authorization

Better Auth owns users, credentials, verification, resets and sessions, all in
PostgreSQL, with Resend delivering authentication email.

Identity is **one table**. `User` carries Better Auth's own columns plus the
application's: `role`, `firstName`, `lastName`, `board`, `grade`, `school`,
`teacherSubject`, `phone`, `parentEmail`, `onboardedAt`. Authorization therefore
reads role and scope from the same row the session already resolves — no second
query, and nothing to drift. The previous design mirrored board/grade/school onto
provider token claims, and the claim copy lagged a refresh behind a profile save,
which is what made onboarding re-prompt students who had already completed it.

Every route enforces, beyond authentication:

- **Ownership** — students reach their own rows only.
- **Relationship** — a teacher may see a student only if that student has sat one
  of the teacher's papers (`teacherTeachesStudent`).
- **Subject and school scope** — a teacher's uploads and reads are bound to their
  assigned subject, and a published paper is discoverable only by students at the
  same school.

Browser sessions use secure HTTP-only cookies. The bearer plugin is enabled for a
future native client.

## Storage

The API validates ownership, content type and size, then **chooses** the object
key and returns a short-lived presigned URL. It never accepts a key from the
client, which is what makes the `{S3_ENV}/scans/{userId}/…` prefix a real
ownership boundary rather than a convention.

Clients upload and download directly from S3. **Express never proxies or
base64-encodes a file body** — including the teacher's question paper, which used
to be multiparted through the API and parsed in-process.

New uploads use the `public-read` object ACL. The bucket must have ACLs enabled,
must not ignore public ACLs, and must not grant blanket public read through its
bucket policy. Uploads still require a presigned `PUT`; the resulting object can
be read through its ordinary S3 URL.

All application environments can share `S3_BUCKET`. Every object key is rooted
under the explicit `S3_ENV` (`local`, `development`, `test`, `staging` or
`production`), isolating deployment paths in the same bucket. Local and
development prefixes should have a 7–14 day lifecycle policy. There is no local
S3 emulator and no `S3_ENDPOINT`.

## Live progress

1. The API records a pending attempt and enqueues a grading job.
2. The worker grades and publishes to a Redis channel.
3. **One subscriber per API process** relays to every open SSE response for that
   paper.
4. Clients that cannot hold a stream poll the `Job` table instead.

Step 3 is the part that was broken before. Socket.IO ran without a Redis adapter,
so an event emitted from the worker process never reached a client connected to an
API process — grading progress only ever arrived because the client was also
polling.

## Local development

Native Homebrew services, no containers.

```bash
brew install postgresql@16 redis
brew services start postgresql@16
brew services start redis
createdb cwy

cp .env.example .env      # then fill in the keys — see docs/SETUP.md
pnpm install
pnpm db:deploy
pnpm seed
pnpm dev
```

`pnpm dev` runs web on `:3000`, the API on `:4000` and the worker headless. Vite
proxies `/api` to the API, which keeps the session cookie first-party in
development.

## Containers and deployment

Each app owns a multi-stage Dockerfile. API and worker bundle with `tsup` and
carry `node_modules` forward only because Prisma's query engine is a native binary
that cannot be bundled. The web image is nginx serving the static build; it has no
`/api` proxy, because the API is a separate origin and the browser talks to it
directly with CORS and credentials.

The worker image needs no Chromium layer — the headless PDF renderer was retired.

Only web and API are public. Production uses custom deployment configuration with
secret injection; there is no Terraform or ECS tooling in this repository.
