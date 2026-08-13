# CWY Architecture

CWY will be a small TypeScript monorepo with independently deployable applications and shared packages.

```text
Web / future mobile
        │
        ▼
API + Better Auth + SSE
        │
        ├──► PostgreSQL
        ├──► Redis
        └──► presigned S3 URLs ──► direct client upload/download

API ──► BullMQ / Redis ──► Worker
                            ├──► AI and OCR providers
                            ├──► Resend
                            └──► PostgreSQL / S3
```

SSE is the preferred live progress channel. PostgreSQL stores authoritative job status. If SSE is unavailable or repeatedly disconnects, web and mobile clients fall back to bounded polling of the status endpoint.

## Applications

- **API:** HTTP API, Better Auth, authorization, synchronous domain work, interactive AI operations, BullMQ producers and SSE endpoints.
- **Worker:** independent BullMQ consumers for grading, extraction, reports, notifications and study-plan jobs. It does not listen on a port or accept product traffic.
- **Web:** React/Vite browser client. A future mobile client will consume the same API contracts.

Reserved local ports are web `3000` and API `4000`.

## Packages

- **core:** framework-independent domain logic. `src/ai` will contain AI/OCR provider adapters, prompts, structured outputs, retries, guardrails and grading orchestration.
- **db:** Prisma schema, migrations and the shared Prisma client. PostgreSQL remains the system of record.
- **config:** environment validation, constants, shared types and Zod API/job contracts under `src/contracts`.
- **utilities:** small shared adapters. `queue` holds BullMQ names, payloads and producers; `storage` holds S3 presigning and object-key validation.

Packages must not start servers or worker processes. A small module remains in `utilities` unless it develops a genuinely independent API or dependency boundary.

## Authentication and authorization

Better Auth will own users, passwords, verification, resets and sessions in PostgreSQL. Resend will deliver authentication email. The API will continue to enforce application roles, ownership, school and teacher-subject scopes.

Browser sessions will use secure HTTP-only cookies. A future native client will use Better Auth's mobile integration and secure device storage.

## Storage

The API will validate ownership, object keys, content types and size before returning short-lived presigned URLs. Clients upload and download directly from S3; Express must never proxy or base64-encode file bodies.

Each environment injects its own `S3_BUCKET`. Development uses a real, isolated S3 bucket with a 7–14 day lifecycle policy. There is no local S3 emulator or `S3_ENDPOINT`.

## Local development

Developers install PostgreSQL 16 and Redis 7 on the host. Application processes will run through `pnpm dev` after their code is migrated; local infrastructure containers are intentionally excluded.

```bash
brew install postgresql@16 redis
brew services start postgresql@16
brew services start redis
createdb cwy

cp .env.example .env
pnpm install
pnpm dev
```

The current repository is only a structural shell, so `pnpm dev` has no application tasks yet.

## Containers and deployment

Each app owns a Dockerfile. The initial Dockerfiles are deliberate placeholders and will receive multi-stage build/runtime instructions when code migration begins. Production will use custom deployment configuration and secret injection; only web and API will be public.
