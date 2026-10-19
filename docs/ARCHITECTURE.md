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

| Path          | Role                                                                                                                                                      |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`    | HTTP API, Better Auth, authorization, synchronous domain work, interactive AI (doubt, tutor), BullMQ producers, SSE endpoints. 24 routers, 154 endpoints. |
| `apps/worker` | BullMQ consumers: grading, report generation, paper extraction, notifications, study plans. No port, no product traffic.                                  |
| `apps/web`    | React 19 / Vite 8 / Tailwind 4 browser client. A future mobile client consumes the same contracts.                                                        |

## Packages

| Path                 | Contents                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/config`    | Env validation (Zod, fail-fast at boot), MVP constants, IST/ISO date helpers, the logger, and the shared API + job contracts under `src/contracts`.       |
| `packages/db`        | Prisma schema, migrations and the shared client.                                                                                                          |
| `packages/core`      | Framework-independent domain logic. `src/ai` holds the Gemini provider, prompts, guardrails, grading orchestration and OCR.                               |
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

Identity and authorization are **separate**, and that split is the core of the
multi-tenant design.

`User` is who someone IS: Better Auth's columns plus `platformRole`,
`firstName`, `lastName`, `phone`, `parentEmail`, `credentialMode`,
`mustChangePassword`. `TenantMembership` is what they may DO, in ONE workspace:
role, status, academic profile (`board`, `grade`, section, roll number) and
subject assignments. The same person can be a Grade 12 student at their school
and a Grade 10 student in the first-party tenant, and neither answer is "their"
board.

The session proves identity; every authorization input is re-read per request
from the live `User` row and the resolved membership. Nothing mutable is trusted
from the session's cached copy — Better Auth caches additional fields in a signed
cookie for five minutes, which is long enough for a student who has just replaced
a temporary password to keep being sent back to that screen. The same shape of
bug existed before, when provider token claims lagged a profile save and
re-prompted students who had already finished onboarding.

Every route enforces, beyond authentication:

- **Tenant** — the request resolves exactly one tenant, from the `/school/:slug`
  path or the `X-CWY-Tenant-Slug` header (a hint, never authority; conflicting
  hints are rejected rather than silently resolved). Every resource is re-loaded
  with `tenantId` in the query, so another workspace's row is not found at all.
- **Capability** — routers ask `can(ctx, capability)` from `@cwy/core`; they do
  not compare roles. A capability is necessary, never sufficient.
- **Ownership** — students reach their own rows only.
- **Relationship** — a teacher may see a student who is enrolled in a classroom
  they are assigned to (`staffTeachesStudent`). This replaced inferring the
  relationship from paper history, which granted access the school never gave —
  any student who opened a published paper became reportable — and withheld
  access it did, leaving a newly assigned teacher with an empty roster.
- **Subject scope** — a teacher's uploads and reads are bound to their assigned
  subjects, and a published paper is `TENANT`-owned, so it is discoverable only
  inside the school that produced it.

A **platform** operator (`PLATFORM_ADMIN` / `PLATFORM_SUPER_ADMIN`) manages
tenants and has no view inside one. Reaching a school's data requires an explicit
audited support action; there is no role that reads every student on the
platform. The bootstrap super admin is environment-backed and reconciled into
Better Auth on every API startup.

Browser sessions use secure HTTP-only cookies. The bearer plugin is enabled for a
future native client.

## Academic years

`AcademicYear` is one platform-wide table; exactly one row is **active**, and
that only means "the year new schools start on, and the one CWY's own workspace
runs". Each school has its own year, `Tenant.currentAcademicYearId`, and every
tenant-scoped "this year" read asks `academicYearOfTenant()` in `@cwy/db` — the
curriculum selection, classroom creation, roster import, the student pickers
(`offered*Where()` scope to the tenant's year without a query) and the teacher
console.

The platform opens a year by cloning the tree (`POST /curriculum/years`, new
`key`s, same `conceptKey`s). That moves no school. A school's admin starts it
from **Academic year** in the school console (`POST
/tenant-admin/academic-year/start` → `startAcademicYear()` in
`packages/core/src/tenancy/rollover.ts`): one transaction that carries its
offerings forward (`carryOfferingsForward`, for that tenant only), copies every
live classroom with its class teacher, re-points each teacher scope at the new
year's subject/unit by conceptKey (a unit the new syllabus dropped is reported,
never widened to the whole subject), ends every old enrolment, archives the old
classrooms and moves the school's year. Students keep their accounts and history
and are imported again per grade. Re-running it is a no-op.

A previous year is read-only, enforced by the server: every paper write against
an archived classroom answers 409. Teachers read it through `?year=` on the
teacher lists (`teacherYear()` in `apps/api/src/lib/teacherScope.ts`).

Content is not cloned with the tree: a question stays filed under the sub-topic
row it was written against (`Question.subtopicId`), and so do scaffold levels
and a school's resource picks. Every read that connects content to the tree
therefore resolves by **conceptKey** to the reader's year, through the helpers
in `packages/db/src/content.ts` (`questionsUnderWhere`, `frequencyByConcept`,
`scaffoldLevelsOf`, `resourcePicksOf`, `topicsOfYearByConcept`) — never by
joining on a row id. A route addressed by a sub-topic id accepts any year's
(a report or task card hands out the question's own). Confidence bands are
written under the workspace's year's topic and read by concept
(`confidenceBandsFor` in `@cwy/core`), so a band computed before a rollover
still answers after it.

## Storage

The API validates ownership, content type and size, then **chooses** the object
key and returns a short-lived presigned URL. It never accepts a key from the
client, which is what makes the `{S3_ENV}/tenants/{tenantId}/{category}/{userId}/…`
prefix a real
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

A platform operator's past-paper PDF goes under its own category,
`{S3_ENV}/tenants/{firstPartyTenantId}/past-papers/{operatorId}/…`, so a teacher's
`papers/` upload can never be registered as a paper for every school. The same
extraction job reads both, then files each question under a real sub-topic of
the subject in one bounded model call (`core/ai/conceptTag.ts`). How past papers
are staged, published, withdrawn and given help content — including the
`cwy.paperhelp/1` file — is in `PAPER_HELP.md`.

Class books — PDFs a principal gives one classroom (`ClassBook`, up to
`MAX_BOOK_BYTES`) — are the one category owned by a classroom rather than a
person: `{S3_ENV}/tenants/{tenantId}/books/{classroomId}/{uuid}.pdf`, built by
`bookKey()`. The school console (`routes/books.ts`, `manage:classrooms`: the
school admin and CWY support) presigns, registers, lists and removes; register
re-checks the key against the classroom in the path. A student lists the books
of the classes they are enrolled in now (`GET /me/books`) and gets a five-minute
presigned `GET` per book after the enrolment is re-read with the tenant. Removal
sets `removedAt` and deletes the object best-effort.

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

## Scheduled jobs

Registered by `scheduleRepeatableJobs()` in `packages/utilities/src/queue`, run by
`apps/worker`, all in `Asia/Kolkata`. Each schedule is overridable from env.

| Job                          | Queue           | Default (IST) | Env                  |
| ---------------------------- | --------------- | ------------- | -------------------- |
| Practice-topic common errors | `common-errors` | 01:30 daily   | `COMMON_ERRORS_CRON` |
| Daily study plans            | `study-plan`    | 03:00 daily   | `STUDY_PLAN_CRON`    |
| Weekly revision sheet        | `notifications` | 06:00 Monday  | `WEEKLY_SHEET_CRON`  |
| Due task cards               | `notifications` | 18:00 daily   | `NOTIF_CRON`         |
| Parent digest                | `notifications` | 18:00 Sunday  | `PARENT_DIGEST_CRON` |
| Formula brush-up             | `notifications` | every 90 days | —                    |

**Common errors** is the briefing a student reads before Practice → Practice by
topic: what students _at their school_ most often get wrong in that topic. It is
pooled per tenant and never across schools, and built only from that tenant's
practice-by-topic attempts (`Attempt` rows on `practice_…` PRACTICE papers, grouped
by the question's topic) over the last 90 days. The nightly sweep finds every
(tenant, topic) with a wrong attempt newer than its last look and fans out one
refresh job per pair; a topic with nothing new costs nothing. A refresh below 10
wrong attempts or 3 students calls no model and keeps whatever summary exists.
Above it, the most-missed questions (capped and clamped) go to Gemini with their
per-option wrong-choice counts, and the result is stored in `TopicCommonErrors`,
keyed on `(tenantId, conceptKey)` so it survives an academic-year clone. The
counts a student sees are computed from the data, never taken from the model, and
an error that names an option is dropped — the briefing is read before practising
the very questions it came from. `GET /practice/topics/:topicId/common-errors`
reads it; the route never calls the model. Logic in
`packages/core/src/commonErrors.ts`, the prompt in `ai/prompts.ts`.

## Local development

Native Homebrew services, no containers.

```bash
brew install postgresql@16 redis
brew services start postgresql@16
brew services start redis
createdb cwy

cp .env.example .env      # then fill in the keys, including the super-admin pair
pnpm install
pnpm db:deploy
pnpm db:seed              # curriculum, questions, papers — content only
pnpm dev
```

The seed creates no accounts. On first boot the API reconciles the first-party
workspace and the `PLATFORM_SUPER_ADMIN_EMAIL` account, and that admin is the
only way in: sign in at `/staff`, create a school, and build its staff, classrooms
and roster through the console the way an operator would.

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

For the release sequence, environment checklist and database reset decision, see
[DEPLOYMENT.md](DEPLOYMENT.md).
