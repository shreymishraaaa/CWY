# Deploying CWY after PRs #10 and #5

Use one reviewed release commit for the API, worker and web. The PRs merged into
`dev`; the rollover and release-readiness fixes must also be published and included
in the branch your host deploys. `main` and `dev` are separate release candidates.
This repository currently has Dockerfiles, but no GitHub Actions deployment workflow.
A merge alone is not evidence that a host deployed it.

## Database: migrate by default; a reset is optional

The release contains six new migrations relative to the pre-PR-10 `dev` revision,
including board/grade lookup tables, school-year settings, class books, theory
notes and common-error summaries. The later rollover and portal fixes do not add
a migration. `pnpm db:deploy` applies whatever this database is missing; the exact
pending set depends on its existing migration history.

The board/grade migration converts values in place and preserves records, but it
also drops the old PostgreSQL enum types. **Stop the old API and worker before
applying it. Do not use a rolling deployment across that schema transition.** Old
Prisma clients can still cast parameters to those enum types and will fail even
though the stored data survived.

| Database state                                                    | Action                                                                                                                                                          |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing CWY database with this migration history                 | Take a restorable backup, stop old processes, apply `pnpm db:deploy`, then start the new release. A reset is not required.                                      |
| Empty database                                                    | Apply all migrations, seed content and bootstrap the operator through API startup.                                                                              |
| Disposable demo data and a deliberate clean start                 | Prefer creating a new empty database and switching **both** `DATABASE_URL` and `DIRECT_URL` to it. Keep the previous database/backup until verification passes. |
| Legacy schema, failed migrations, missing history or schema drift | Inspect `pnpm db:status` and rehearse on a restored copy first. Do not guess a baseline or mark failed migrations applied.                                      |

Do not use `prisma migrate reset`, `db push`, or `migrate dev` as production rollout
commands. A fresh database removes every school, account, password, result and
history from the new installation; an ordinary roster import cannot recover them.
No production reset or migration is performed by this document.

## Services and environment

Use Node 22 and the repository-pinned pnpm/Prisma versions. The runtime is three
services: static **web**, **API** (port 4000 by default), and a continuously running
**worker** with no HTTP port. PostgreSQL 16 and Redis are shared by API and worker.
Use a Redis database dedicated to this environment; an old deployment's pending
jobs must not be pointed at a newly empty PostgreSQL database.

| Setting                                                       | Requirement                                                                                                                         |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`, `DIRECT_URL`                                  | Target the same database. `DIRECT_URL` must be suitable for migrations, without a transaction-pooling proxy.                        |
| `REDIS_URL`                                                   | Reachable from API and worker; isolate staging from production.                                                                     |
| `NODE_ENV`                                                    | `production` on deployed API and worker.                                                                                            |
| `BETTER_AUTH_SECRET`                                          | A strong secret of at least 32 characters; stable across instances/restarts.                                                        |
| `BETTER_AUTH_URL`                                             | Public HTTPS API origin.                                                                                                            |
| `WEB_ORIGIN`                                                  | Public HTTPS web origin.                                                                                                            |
| `BETTER_AUTH_TRUSTED_ORIGINS`                                 | Comma-separated exact web origins allowed to sign in. Include any supported school subdomains.                                      |
| `VITE_API_URL`                                                | Public API origin, supplied **when building the web**, not just at runtime.                                                         |
| `PLATFORM_SUPER_ADMIN_EMAIL`, `PLATFORM_SUPER_ADMIN_PASSWORD` | Set together on the API before first boot. Password at least 12 characters. This account signs in at `/staff`.                      |
| `PLATFORM_BYPASS_ENABLED`                                     | `false`; the development bypass must never be enabled in production.                                                                |
| `S3_BUCKET`, `AWS_REGION`, `S3_ENV`                           | Existing S3 bucket and `S3_ENV=production` (use `staging` for staging). Provide runtime AWS credentials or an appropriate IAM role. |
| `GEMINI_API_KEY`                                              | Required for grading/OCR/paper extraction and Gemini-backed learning features.                                                      |
| `OPENAI_API_KEY`                                              | Required by this release's topic and Pink-card tutors. Optional `OPENAI_TUTOR_MODEL` overrides its configured model.                |
| `RESEND_API_KEY`, `EMAIL_FROM`                                | Required for real verification, password-reset and notification delivery. Sender domain must be verified.                           |

The current session cookie uses `SameSite=Lax`. Keep the web and API on the same
site, for example `https://cwy.example.org` and `https://api.cwy.example.org`.
Unrelated hosting-provider domains are not an equivalent login test: browsers may
withhold the cookie on the cross-site API request. Use HTTPS and test an actual
browser login on the final domains before inviting students.

S3 CORS must allow the deployed web origins to `GET`, `PUT` and `HEAD` directly,
including the upload headers used by the client. The runtime needs appropriate
object permissions under its environment prefix. File bodies never pass through
the API. Ensure the load balancer permits SSE streaming without buffering and
with an idle timeout longer than the server's heartbeat interval.

## Release sequence

### Coolify configuration for this demo

Use three Git applications with the Dockerfile build strategy, all on the same
release commit. Keep the **Base Directory at the repository root**; the Dockerfiles
copy shared packages and the root lockfile.

| Application | Dockerfile location      | Internal port | Public domain                    |
| ----------- | ------------------------ | ------------- | -------------------------------- |
| API         | `apps/api/Dockerfile`    | `4000`        | API HTTPS domain                 |
| Worker      | `apps/worker/Dockerfile` | None          | None; disable HTTP health checks |
| Web         | `apps/web/Dockerfile`    | `8080`        | Web HTTPS domain                 |

Set the runtime secrets from the table above on API/worker. Set `VITE_API_URL` as
a **build-time** variable on web. These three services must reach the same
PostgreSQL and Redis instances over their Coolify/Docker network. Container
`localhost` is not the database container. Keep automatic deployments disabled
during this coordinated upgrade.

Coolify's pre-deployment command executes in the **current/old container** and is
skipped on a first deployment. Its post-deployment command runs after the deploy
has already been marked successful. Neither is sufficient by itself for this
schema transition: use the new release image or checkout for step 4 below.
See [Coolify's Dockerfile deployment commands](https://coolify.io/docs/applications/builds/dockerfile#deployment-commands)
and [environment-variable settings](https://coolify.io/docs/applications/configuration/environment-variables).

On the Coolify server, a one-off migration container can use the new API image
shown in its build log. Substitute the actual image and database network; the
protected environment file must contain the intended database URLs:

```sh
docker run --rm --network DATABASE_NETWORK --env-file /secure/cwy-release.env \
  NEW_API_IMAGE prisma migrate deploy --schema packages/db/prisma/schema.prisma
```

Build the release before this command, keep the old API/worker stopped, and wait
for migration success before starting the new services. A separate full checkout
with Node 22 and dependencies is still needed for the content seed. Do not try
`pnpm db:seed` in the slim API runtime container.

The existing deployment is a disposable demo. Keeping it and applying migrations
is the shortest path. For a clean demo instead, create a new empty PostgreSQL
database, change both database URLs, use an empty dedicated Redis database, then
follow the fresh-install steps below. Recreate the school, staff, classes and
student imports afterward; existing accounts will not exist in the new database.

### Apply the release

1. Publish and merge the reviewed fixes, then choose the exact release commit.
   Build all three artifacts from it. For Docker builds from the repository root:

   ```sh
   docker build -f apps/api/Dockerfile -t cwy-api:RELEASE .
   docker build -f apps/worker/Dockerfile -t cwy-worker:RELEASE .
   docker build -f apps/web/Dockerfile --build-arg VITE_API_URL=https://api.cwy.example.org -t cwy-web:RELEASE .
   ```

   Replace the example domain and release tag. For a source-based build, run
   `pnpm install --frozen-lockfile`, `pnpm db:generate`, then `pnpm build` with the
   build environment configured. Do not upgrade Prisma as part of this rollout.

2. Check migrations using the release checkout and the intended database's secrets:

   ```sh
   ENV_FILE=/secure/cwy-release.env pnpm db:status
   ```

   This is read-only. Pending migrations normally produce a nonzero exit status;
   inspect the output rather than assuming every nonzero status means failure.
   Capture a provider snapshot or `pg_dump` backup and verify its restore procedure.

3. Put the app in maintenance mode, let active assessment jobs finish, and stop
   every old API and worker instance. Retain existing Redis jobs for an in-place
   upgrade; use a fresh dedicated Redis database for a deliberate fresh start.

4. Apply the committed migrations **once**, with the release's Prisma 6.19.3 CLI:

   ```sh
   ENV_FILE=/secure/cwy-release.env pnpm db:deploy
   ENV_FILE=/secure/cwy-release.env pnpm db:status
   ```

   The API runtime image also supports this release-job command with environment
   secrets injected by the host:

   ```sh
   prisma migrate deploy --schema packages/db/prisma/schema.prisma
   ```

   If it fails, leave traffic stopped and investigate. Do not start the old
   binaries against the partially upgraded database or automatically reset it.

5. Seed on a new database, or when intentionally loading the bundled curriculum:

   ```sh
   ENV_FILE=/secure/cwy-release.env pnpm db:seed
   ```

   Run this from a release checkout/job with full dependencies. The slim API
   runtime image includes migrations, but not the TypeScript seed runner and all
   its source dependencies. The seed upserts bundled curriculum/questions/papers;
   it creates no people or schools and does not restore a roster. It may refresh
   content at the seed's own stable IDs, so it is not a required step on every
   unrelated application deploy.

6. Start the new API, then worker, and serve the new web artifact. API startup
   creates the first-party workspace and reconciles the configured super admin.
   **On a fresh install, run the seed once more after this first API boot** so its
   first-party curriculum selection/classrooms can be populated. Schools are
   created through the console and receive their own curriculum at onboarding.

7. Before reopening traffic, run the checks below. If rollback is necessary after
   the enum migration, restore the database backup and the matching old binaries
   together; rolling back only the application is insufficient.

## Acceptance checks on the deployed environment

- `/health` responds; API bootstrap and worker startup logs are clean. The health
  route alone does not prove Redis, S3, mail or AI connectivity.
- Sign in at `/staff` as the super admin. Create a throwaway school, choose its
  boards, create a teacher and class, and assign the teacher's classroom subject.
- Import two students. IDs must be permanent and unique within the school, not a
  class-local roll number that gets reused every year. Invalid CSV rows must be
  shown before submission; quoted names/passwords must import intact.
- Sign in as a student through `/school/<slug>`, change the temporary password,
  and confirm the dashboard loads without another login or password-change loop.
- Publish a teacher paper. Confirm another class/school cannot read it, answer an
  MCQ through the attempt ladder, submit, and wait for the worker-generated report.
- Exercise one real Gemini grading call, an OpenAI tutor turn, a direct S3 upload
  and download, and a Resend verification/reset message. Verify provider keys,
  quota/billing and delivery with the actual deployment credentials.
- In the throwaway school, start the next academic year and re-import a student
  with the **same ID and name** into the new class. Confirm one account remains,
  the chosen password still works, the imported password was ignored, and the old
  report remains intact. Existing-ID re-enrolment requires school-wide admin access.
- Unknown API paths should return 404; signed-out protected routes return 401;
  student access to staff endpoints and cross-school data is rejected.

The local release review is not a production deployment test. Record the deployed
commit, migration status and these smoke-test results before declaring rollout done.

## Local verification — 19 October 2026

- Typecheck and lint passed; 593 automated tests passed, including eight roster
  parser regressions. API, worker and web builds passed. Web still reports a
  large-bundle warning; it does not prevent the build.
- All 17 migrations applied to an empty PostgreSQL 16 database, content seeding
  succeeded before and after bootstrap, and migration status reported up to date.
  An upgrade from the pre-PR-10 schema was also exercised during the first review.
- Through the rebuilt API: school/class creation, student import, first password
  change, rollover, returning import, duplicate retry and subsequent login passed.
  Identity/password preservation and historical-report isolation were checked.
- Tenant isolation passed for practice progress, parent solutions, examples,
  resources, scaffold questions/attempts and question-report targets.
- A real Redis worker completed an MCQ paper's report after a wrong/right attempt
  ladder. Blue scoring, idempotent submission, answer redaction, live SSE delivery
  and job polling passed. The browser blocked malformed CSV and confirmed that a
  returning student's password stayed unchanged after a quoted CSV import.
- Actual Coolify deployment, Alpine Docker image builds, final-domain HTTPS
  cookies and live AI/S3/email providers remain deployment checks. Docker was
  unavailable locally; provider credentials were deliberately not used in the
  disposable test environment.
