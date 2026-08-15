---
name: add-api-endpoint
description: Add or modify an HTTP endpoint in apps/api. Use when creating a route, changing a request or response shape, adding a router, or reviewing an endpoint's authorization. Covers the response envelope, Zod contracts, ownership guards, rate limiting and router mounting.
---

# Add an API endpoint

## Before writing anything

Read the router you are adding to. Endpoints in this codebase are consistent by
convention, not by framework magic, so the surrounding file is the specification.

## Procedure

1. **Put the request schema in `packages/config/src/contracts/api.ts`**, not
   inline in the route. The web app imports the same schema for its form
   resolvers, which is what stops a form and its endpoint drifting apart. Export
   the inferred type alongside it.

2. **Write the handler** in the matching router under `apps/api/src/routes/`:

   ```ts
   router.get(
     '/:id',
     rateLimit({ windowMs: 60_000, max: 30, label: 'thing', keyBy: 'user' }),
     asyncHandler(async (req, res) => {
       const parsed = thingBody.safeParse(req.body);
       if (!parsed.success) return fail(res, 400, 'A clear, user-facing message.');
       // …
       ok(res, result);
     }),
   );
   ```

   - `ok()` / `fail()` from `../lib/envelope` — every response is
     `{ success, data?, error? }`. Never return a bare object.
   - `param(req, 'id')` from `../lib/params` — **never** `req.params.id`. Express 5
     types params as `string | string[]` because of its repeated-param syntax.
   - Error messages are shown to students and teachers. Write them as such, and
     never leak an internal message or a stack trace.

3. **Add the authorization guard.** Authentication is not authorization. Pick the
   narrowest that fits:

   | Need | Use |
   |---|---|
   | Signed in | `requireAuth` |
   | A specific role | `requireRole('TEACHER', 'ADMIN')` |
   | Verified email (anything that costs money or writes assessment data) | `requireVerified` |
   | The caller's own board/grade scope | `studentScope(req)` from `../lib/access` |
   | Reading a student's data | `canAccessStudent(req, studentId)` |
   | Reading an exam session's reports | `canAccessPaper(req, spId)` |
   | Touching a teacher's paper | `loadTeacherPaper(req, paperId)` in the teacher router |

   For a resource that does not belong to the caller, return **404, not 403**,
   when the existence of the resource is itself not theirs to learn — another
   student's session or grading job, for example.

4. **Mount it** in `apps/api/src/app.ts` under its own prefix.

5. **Verify** with the `verify-changes` skill.

## Traps

**A router mounted at a bare `/api/v1` must apply `requireAuth` per route, not via
`router.use`.** Otherwise every unmatched path under that prefix answers 401
instead of 404, and a typo in a client URL looks like an auth bug. Only
`questions` and `exam` are mounted bare, because they own several top-level paths
(`/subjects`, `/papers`, `/student-papers`). Any new router should get its own
prefix and may then use `router.use(requireAuth)`.

**Annotate an exported router explicitly:** `export const fooRouter: Router =
Router();`. Without it TypeScript cannot name the inferred type without
referencing a transitive `@types` path, and the build fails.

**Never accept an S3 object key from the client and use it unchecked.** Run
`isKeyOwnedBy(key, userId, 'scans' | 'doubts' | 'papers')`. The prefix check is
the ownership check.

**Ownership guards are the thing most often forgotten.** Five teacher endpoints
shipped without one — a `paperId` was taken from the path and used directly, so
any teacher could read another's class data. If a handler reads an id from the
path or body, ask what stops the caller passing someone else's.

## Answer-key redaction

Any endpoint that serves a `Question` must project it:

- `stripQuestionForExam()` — exam and practice delivery. Removes the answer key
  **and** all seven learning-support fields.
- `stripQuestionAnswerFields()` — post-submission surfaces (task cards, reports),
  where support material is legitimately visible.

`options` ships by design; `correctOptionIdx` and `correctAnswer` never do
pre-submission. Both helpers live in `@cwy/core`.
