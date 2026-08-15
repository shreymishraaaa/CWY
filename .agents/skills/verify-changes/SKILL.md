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

- A teacher reading a student they **do not** teach → 403.
- An object key under another user's prefix → 403.
- The AI tutor on a question not in the caller's Pink bucket → 403.
- A presign against an already-submitted session → rejected.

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
