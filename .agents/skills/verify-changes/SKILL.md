---
name: verify-changes
description: Verify a change before calling it done. Use after implementing a feature or fix, before opening a PR, or when asked whether something works. Covers the static checks, the parity gate, and the live end-to-end walkthrough against seeded data.
---

# Verify a change

Static checks prove a change compiles. They do not prove it works. Most defects
found in this codebase were found by running the thing and looking at the result.

## 1. Static

```bash
pnpm typecheck && pnpm test && pnpm lint
```

All three must be clean. Warnings are worth reading — an "unused eslint-disable"
warning is how a broken lint rule was caught, because the disable comments in two
files were suddenly reported as unnecessary.

`pnpm test` includes the AI parity suites. If they fail, stop and read them before
touching anything: 23 attack payloads must trip, 24 benign inputs must not, and the
SM-2 golden values must match.

## 2. Bring up the stack

```bash
pnpm db:deploy && pnpm seed     # only if the schema or seed changed
pnpm dev
```

Web on `:3000`, API on `:4000`, worker headless. Dev accounts are in
`docs/SETUP.md`; the password is `cwy-dev-password`.

Sanity:

```bash
curl -s localhost:4000/health
curl -s -c /tmp/c.txt -X POST localhost:4000/api/auth/sign-in/email \
  -H 'Content-Type: application/json' \
  -d '{"email":"student@cwy.local","password":"cwy-dev-password"}'
curl -s -b /tmp/c.txt localhost:4000/api/v1/me
```

## 3. Exercise what you changed

Pick the walkthrough that matches. Do not skip to the end.

**Exam and grading**

1. `GET /api/v1/papers?board=CBSE&grade=TEN` lists papers.
2. `GET /api/v1/papers/paper_cbse10_mock1` — **check the payload for leaked
   fields.** No `correctOptionIdx`, no `correctAnswer`, none of the seven assist
   fields. `options` and `text` should be present.
3. `POST /student-papers` twice with the same paper — the second must **resume**
   the same session, not fork a new one.
4. Answer an MCQ wrong: expect `unlock_attempt_2` with the HINTS tier revealing
   only `tipsText`.
5. Answer correctly: expect a finalized bin with the right marks multiplier
   (Blue = 50%).
6. Re-attempt the finalized question: expect 409.
7. Submit, then submit again: idempotent.

**Async jobs**

Watch the worker log, then confirm the `Job` row and the SSE stream:

```bash
psql -U postgres -h localhost -d cwy -c \
  'SELECT id,type,state FROM "Job" ORDER BY "updatedAt" DESC LIMIT 5;'
curl -sN -b /tmp/c.txt localhost:4000/api/v1/events/student-papers/<spId>
```

A job that completes must leave `state = completed` **and** deliver its event.
`GET /jobs/:id` must return the same result as the stream.

**Web**

Run it and look at the screen. Confirm the brand palette survived (paper canvas,
forest headings), the bins render with the right colours, and the page actually
shows seeded data rather than an empty state.

## 4. Authorization negatives — always

These are cheap and they are where the real bugs were:

```bash
curl -s localhost:4000/api/v1/does-not-exist          # 404, NOT 401
curl -s -b /tmp/student.txt localhost:4000/api/v1/teacher/roster?board=CBSE&grade=TEN   # 403
curl -s -b /tmp/student.txt localhost:4000/api/v1/admin/reports                          # 403
curl -s -o /dev/null -w '%{http_code}\n' localhost:4000/api/v1/me                        # 401 signed out
```

Then, for anything touching student or teacher data:

- A teacher reading a student **not enrolled in one of their classrooms** → 403.
- An object key under another user's prefix → 403.
- The AI tutor on a question not in the caller's Pink bucket → 403.
- A presign against an already-submitted session → rejected.

## 4b. Tenant isolation — always, for anything touching product data

The seeds give you two workspaces and one person in both, precisely so these are
one command each. Sign in as each dev account (all `cwy-dev-password`) and check:

```bash
# A first-party teacher forging the school's tenant header.
curl -s -o /dev/null -w '%{http_code}\n' -b /tmp/teacher.txt \
  -H 'x-cwy-tenant-slug: dps-rkp' 'localhost:4000/api/v1/teacher/papers?board=CBSE&grade=TEN'   # 403

# A school admin reaching the platform console.
curl -s -o /dev/null -w '%{http_code}\n' -b /tmp/schooladmin.txt \
  localhost:4000/api/v1/platform/tenants                                                        # 403

# A platform SUPER ADMIN reading a school's roster. Managing tenants is not
# access inside one — this must fail.
curl -s -o /dev/null -w '%{http_code}\n' -b /tmp/super.txt \
  -H 'x-cwy-tenant-slug: dps-rkp' localhost:4000/api/v1/tenant-admin/students                   # 403

# Conflicting host and header hints are rejected, never silently resolved.
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: dps-rkp.localhost' \
  -H 'x-cwy-tenant-slug: cwy' 'localhost:4000/api/v1/tenant?slug=cwy'                           # 400
```

And the positive case that proves the model, using `dual@cwy.local` — one person,
one session, two workspaces:

```bash
curl -s -b /tmp/dual.txt -H 'x-cwy-tenant-slug: dps-rkp' localhost:4000/api/v1/me   # CBSE TWELVE
curl -s -b /tmp/dual.txt localhost:4000/api/v1/me                                   # ICSE TEN
```

If your change added a table, a cache key, a queue payload or an S3 key, also
confirm no row can exist without a tenant:

```bash
psql -U postgres -h localhost -d cwy -c 'SELECT count(*) FROM "YourTable" WHERE "tenantId" IS NULL;'
```

## 5. Report honestly

Say what you ran and what it showed. If a step was skipped, say which and why. If
something is partly done, say so — a green typecheck is not evidence a feature
works.

Known-noisy things that are **not** your change breaking:

- Two "no authored bank math-cbse-*.json" warnings during the seed. Only the ICSE
  banks exist.
- A single `react-hooks/exhaustive-deps` warning in `TeacherPapersCard.tsx`.
- "Mocking Resend delivery" in the log when `RESEND_API_KEY` is unset — the action
  link is in that log line.
