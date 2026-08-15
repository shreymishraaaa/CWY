# CWY Migration — record

This document described intended work. It is now a record of what was done, so
that decisions and deliberate behavioural changes are recoverable later.

The source repository (`../CWY`) was treated as read-only throughout and is
unmodified. For current status and next steps see [PROGRESS.md](../PROGRESS.md);
for conventions see [AGENTS.md](../AGENTS.md).

Migrated **pre-launch**, with no production users. That decision removed the entire
identity-cutover programme — export, ID preservation, reconciliation, forced
password reset — and is why Better Auth was built clean. The procedure is retained
as a reference section at the end.

## 1. Applications and packages — done

React moved to `apps/web`, Express to `apps/api`, BullMQ consumers to
`apps/worker`. Domain and AI logic to `packages/core`, Prisma to `packages/db`,
contracts and configuration to `packages/config`, queue and storage adapters to
`packages/utilities`.

API response shapes are preserved exactly: the `{ success, data?, error? }`
envelope is byte-identical, so the client's `unwrap()` needed no change.

Logic that had been trapped inside route files was extracted on the way through —
the garden streak rules, the analytics aggregation, the teacher overview, the study
plan generator and the answer-key redaction contract. All of it is now unit-tested;
none of it was before.

## 2. FastAPI retired — done

Ported to `packages/core/src/ai`, with parity tests landing before anything
depended on them:

- SM-2's golden values from `test_sm2.py`. The scheduler had existed **twice** —
  Python, plus an untested TypeScript mirror in the API — and is now one
  implementation.
- The guardrail red-team suite: 23 attack payloads must trip, 24 benign inputs
  must not. It passed on the first run, which is the strongest evidence the
  hand-rewritten regexes preserved Python's semantics.
- Prompt composition, the tutor heuristics, clamp behaviour, Devanagari detection
  and the paper-solve MCQ acceptance rule.

Prompts are copied **verbatim**, because `guardrails.ts` string-matches them to
detect a leaked system prompt — rewording one silently disables that check.

Interactive operations (doubt, tutor) run in the API; durable and expensive ones
(grading, paper solve) run in the worker. Python, its container, and
`INTERNAL_API_TOKEN` are all gone.

**Improvement on the original:** structured output uses Gemini's native
`responseMimeType` plus a response schema. The Python version asked for JSON in the
prompt and stripped markdown fences by hand.

### Deliberate behavioural changes

1. **Scan OCR is not behaviour-preserving.** Google Cloud Vision's mean per-word
   confidence has no Gemini equivalent, so the model self-reports a `legibility`
   score on the same 0–1 scale and the same 0.7 floor is applied. Different
   measurements, so a different set of scans will route to manual review. **Worth
   re-checking against real scans.**
2. **HEIC photo-doubt now works.** The old GPT-4o path had no HEIC MIME mapping
   even though uploads accepted the format, so those photos always degraded to
   manual review.
3. **Email verification is a link, not a 6-digit code**, and there is now a
   working "forgot password" flow. The old app had none — the only recovery path
   was the provider's account console.

## 3. Keycloak replaced — done

Better Auth through Prisma, with Resend for authentication email.

`UserProfile` was **folded into `User`** rather than given a foreign key as
originally planned. The old split duplicated names against the provider record and
duplicated board/grade/school onto token claims, where the copy lagged a refresh
behind a save — which is what made onboarding re-prompt students who had already
finished it. One row per person removes the entire class of bug.

Student ownership is now enforced by **real foreign keys**. The old schema carried
an explicit warning that ~16 `studentId` columns were bare strings, and that a
provider rebuild would silently detach every student's history — papers, bins,
garden, streaks — with no error anywhere.

## 4. Runtime services simplified — done

- **BullMQ and Redis kept** for durable jobs, retries, schedules and idempotency.
- **Socket.IO replaced by authenticated SSE**, with status persisted in PostgreSQL
  and bounded polling as the fallback. This fixed a real defect: Socket.IO ran
  without a Redis adapter, so worker-emitted events never reached clients connected
  to an API process, and the poller was silently carrying the feature.
- **LocalStack replaced by a real shared bucket** selected through `S3_BUCKET`
  and partitioned by the explicit `S3_ENV` object-key prefix. `S3_ENDPOINT`,
  path-style addressing and the presign-rewrite client are gone. All transfer is
  presigned URLs — including the teacher's PDF, which removed `multer` from the
  API entirely.
- **Custom email verification replaced** by Better Auth and Resend.
- **Terraform/ECS replaced** by three multi-stage Dockerfiles.

## 5. Obsolete surfaces removed — done

FastAPI and all Python; Keycloak (realm JSON, admin client, token utilities, the
hand-rolled Redis OTP); Socket.IO on both sides; LocalStack and `S3_ENDPOINT`;
Appwrite remnants; the `whisper-grade` queue and audio stub (a producer with no
consumer that returned 501 regardless); `prom-client` and `/metrics`; WhatsApp and
FCM delivery; Puppeteer PDF rendering; Terraform and ECS scripts;
`INTERNAL_API_TOKEN`; `docker-compose.yml`; and `loadtest/`, which referenced a
deleted endpoint and a missing script.

Notifications are now in-app rows plus Resend email. The PTM report survives as
data plus printable HTML — the old endpoint rendered it with headless Chromium and
uploaded it to S3 to produce a document the browser can already print.

## Defects found and fixed during the port

Beyond the structural changes, the port surfaced these:

1. **Teacher endpoints were missing ownership guards.** Peer-pair generate, read,
   override and activate, plus the homework overview, took a `paperId` from the
   path with no check that the caller owned that paper — any teacher could read or
   mutate another teacher's class data.
2. **Unknown `/api/v1/*` paths answered 401 instead of 404**, because routers
   mounted at a bare prefix applied `requireAuth` router-wide. This one needed two
   attempts to fix properly.
3. **Scan presign did not check session state**, so a URL could be signed against
   an already-submitted paper, letting a student attach work after the fact.
4. **The "no writes from useEffect" ESLint rule was inverted** when first ported —
   the selector matched a write *containing* a `useEffect`, so the invariant sat in
   the config enforcing nothing. Caught because two files carried
   `eslint-disable` comments that the linter then reported as unused.
5. **The SSE connection indicator was permanently dead.** The old hook returned
   `connected` from a `useRef`, which never triggers a re-render.
6. **`PaperSummary` was declared twice** in the client's types, unioned silently by
   declaration merging.

## Verification

- `pnpm typecheck`, `pnpm lint`, `pnpm test` all clean; 185 tests.
- The parity gate: SM-2 golden values and the 23-trip/24-pass red-team suite.
- Live, against the seeded database: auth, the full attempt ladder with support
  tiers, answer-key redaction, submit, async AI grading, SSE delivery, the polling
  fallback, report generation, teacher roster and overview, and the authorization
  negatives (cross-role, cross-teacher, non-PINK tutor, submitted-session presign).

## Retained reference: identity cutover

Not executed, because there were no production users. If a future migration needs
it:

1. Pause identity writes and export users with the provider's CLI.
2. Import each user with the **existing provider subject as the Better Auth user
   id**, so assessment history stays attached. This is the critical step —
   `studentId` columns now have foreign keys, so a mismatch fails loudly rather
   than silently detaching history, but the ids must still be preserved.
3. Import email, verification state, role and profile attributes. Do not migrate
   sessions.
4. Assign unusable credentials and require a one-time password reset.
5. Reconcile counts, ids, roles and historical ownership before switching traffic.
6. Back up both databases immediately before cutover, retain them through it, and
   delete nothing during the window.
7. Roll traffic back if reconciliation or smoke tests fail.
