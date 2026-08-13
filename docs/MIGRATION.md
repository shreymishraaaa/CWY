# CWY Migration

Migrate incrementally while keeping the existing CWY repository deployable. This document describes the intended work; this shell contains no migrated application code.

## 1. Establish applications and packages

- Move React into `apps/web`, Express into `apps/api`, and BullMQ consumers into `apps/worker` without changing product behavior.
- Move domain logic and AI functionality into `packages/core`, Prisma into `packages/db`, contracts/configuration into `packages/config`, and small queue/storage adapters into `packages/utilities`.
- Preserve current API response shapes during the structural migration.

## 2. Retire FastAPI

- Port SM-2 and deterministic functions first and compare results against existing Python fixtures.
- Port prompts, provider clients, OCR, structured outputs, retry handling and guardrails into `packages/core/src/ai` using Node SDKs.
- Keep interactive AI operations in the API and durable/expensive operations in BullMQ workers.
- Remove FastAPI, Python dependencies, its container and `INTERNAL_API_TOKEN` only after parity tests pass.

## 3. Replace Keycloak

- Add Better Auth through Prisma and use Resend for verification and password-reset email.
- Pause identity writes and export Keycloak users with the Keycloak CLI.
- Import each user using the existing Keycloak subject as the Better Auth user ID so assessment history stays attached.
- Import email, verification state, role and profile attributes; do not migrate active sessions.
- Assign unusable credentials and require a one-time password reset.
- Reconcile counts, IDs, roles and historical ownership before switching traffic.
- Retain backups through cutover, then remove Keycloak services, realm configuration and Keycloak/JWT utilities.

## 4. Simplify runtime services

- Keep BullMQ and Redis for durable jobs, retries, schedules and idempotency.
- Replace Socket.IO with authenticated SSE. Persist status in PostgreSQL; use bounded client-side polling as the fallback when SSE is unavailable or repeatedly disconnects.
- Replace LocalStack with a real development S3 bucket selected through `S3_BUCKET`. All file transfer uses presigned URLs directly between clients and S3.
- Replace custom email verification with Better Auth and Resend.
- Replace Terraform/ECS assets with custom deployment configuration for the web, API and worker Dockerfiles.

## 5. Remove obsolete surfaces

After reference searches and regression tests confirm no callers remain, remove:

- FastAPI/Python code, image and CI jobs.
- Keycloak and Appwrite code, configuration, scripts and stale documents.
- Socket.IO server/client dependencies and proxy configuration.
- LocalStack, initialization scripts and `S3_ENDPOINT` support.
- The unimplemented `whisper-grade` queue and audio stub.
- Prometheus client and endpoint if no external scraper consumes them.
- Terraform, ECS scripts and stale AWS deployment documentation.

## Verification and rollback

- Compare grading, OCR, report and SM-2 behavior against existing fixtures.
- Verify direct S3 uploads, job retries/idempotency, SSE reconnects and polling fallback.
- Verify missing-token, role, ownership, school and cross-user authorization cases.
- Back up the application and Keycloak databases immediately before identity cutover.
- Roll back traffic to the existing deployment if identity reconciliation or critical smoke tests fail; delete nothing during the cutover window.
