# CWY — project instructions

Compete With Yourself: an adaptive assessment and mastery platform for Indian
school students. **Boards and grades are data, not enums.** They live in the
`CurriculumBoard` / `CurriculumGrade` tables, added by a platform operator in the
curriculum console (`/curriculum/levels`); every board/grade column is a plain
code with a foreign key to its row, and `Board` / `Grade` are `string`. CBSE and
ICSE run Grades 6 to 12: `TEN` and `TWELVE` from launch, `G6`–`G9` and `G11`
added by the `classes_6_to_12` migration. A grade is a level, not a syllabus —
the seed's tree covers every subject of 10 and 12 (`SUBJECT_SHELLS`: Mathematics
in `prisma/curriculum.ts`, the rest in `prisma/syllabus/`) and no other grade,
and a class appears to schools and students once an operator builds its
syllabus. A topic the seed creates reaches the schools on its board·grade as one
added in the console does (`offerChapterToFollowers`); one that already existed
is never offered again, so a school's unticking stands. Not a limit: an
operator can add more. Never write
a board or grade list in code: read the tables. A code is permanent once used,
because every curriculum key is built from it (`gradeLabel()` turns `TEN` into
`10` and `G9` into `9`, and must keep doing exactly that for existing codes).

**Papers support MCQs and short, medium and long descriptive answers.**
`ENABLED_QUESTION_TYPES` in `packages/config/src/contracts/authoring.ts` is the
single allowlist for publishing, seed content and authoring pickers. Written
answers can be typed or uploaded as a scan (a photo from the camera or a file),
of up to `MAX_SCAN_PAGES` (10) pages read and graded together as one answer:
`Attempt.scanKeys` holds every page in order, `s3Key` keeps the first for code
from before pages, and `scanKeysOf` is the one reading of both. The worker takes
the pages from the attempt row, and each goes to the grader under its label
("Page 2 of 3", `scanPageLabels`) in the student's order; each stored file is
named by its place too (`page-03-…`, `scanKey`). A worker from before
pages grades page 1 only, so check the Worker's deploy after any change here.
Every scan is read by ONE model, `ANSWER_SCAN_MODEL` (`google/gemini-3.8-flash`),
pinned in `contracts/grading.ts` — deliberately not a setting, so no deployment
can swap the reader of a student's copy. The grader is given the question, its
marking scheme and model answer, its maximum, and the question's own pictures
— of the question that try showed, through `figureMediaFor`, attached ahead of
the answer as "Question figure" (`gradingImageLabels`), for a typed answer too.
Without the figure, an answer built on the wrong lengths of a triangle was
marked full. It returns, in the same call, the verdict, its marks out of that
maximum (`partialMarks`), a reading-confidence score from 0 to 1, and a
transcript of the handwriting (`Attempt.scanTranscript`) copied by the
handwriting reader's own rules (`TRANSCRIPTION_RULES`): word for word, layout
kept, never corrected. A drawing is copied as drawn — a fixture's matches, a
circuit's wiring, a graph's plot — and marked as part of the answer, part by
part, by what it shows (`GRADING_DRAWING_ADDENDUM`). The student sees the AI's marks for every graded written
try, right or not, with that transcript and the confidence, as each try is
graded (`ExamWrittenTries`), and both they and their teacher see it on the
report's question drawer (`GET /reports/:spId/answers/:questionId`). Below
`MIN_SCAN_CONFIDENCE` (0.8), or when that score is missing, the attempt is
flagged for teacher review — as it is when the verdict and the marks contradict
each other (`marks_inconsistent`). A flagged answer has no grade, hint or
mastery bucket, and is excluded from marks and averages until a teacher gives
its marks. **A written answer is right at its pass mark**, decided by the marks
alone, never the model's yes or no (`writtenPassMark` / `passesWrittenAnswer`,
`WRITTEN_PASS_SHARES` in `contracts/grading.ts`): all of a 1-mark question,
half of a 2-mark one, 70% from 3 marks up. **A written answer earns marks, not just a bucket**: an AI-graded
one earns the AI's marks scaled by the try that closed it (`scaledMarks` — 4 of
5 on a first try is 4, on a second 2); a teacher's marks count exactly as
given. A teacher gives a flagged answer marks, not a bucket (the bucket follows,
`binForTeacherMarks`: marks at the pass mark put it where a right answer at
that try lands, below it is Pink), and may change the marks of a graded written answer
(`setQuestionMarks`), which leaves the bucket and the card alone;
`QuestionResult.markedById` says a teacher marked it. `Attempt.reviewReason`
persists the flag; the review queue, a re-mark and the drawer's marks box share
one scope (`answerReviewScope`): the teacher's papers, classrooms and students. An exam has exactly
two clocks — the paper's, and each question's Green/Purple clock. The written
reading window that once ran before the latter is retired; its column
(`Question.answerUnlockSeconds`) awaits a contract migration and must not be
read again.

**A past paper is sat against its clock.** `timerModeForPaper` makes a paper
with an exam year `ENFORCED` at publish (and in the seed); every other paper is
`ADVISORY`. An enforced sitting ends at `startedAt + totalSeconds`
(`contracts/paperClock.ts`), counted by the server — the exam screen counts down
from the `clock` that `GET /student-papers/:spId` reports, never from its own
start, and submits at zero. Past the end and `PAPER_CLOCK_GRACE_SECONDS`, the
attempt route refuses answers and submits, opening the sitting submits it, and
the `paper-clock` sweep submits any left open. Every submit, the student's and
the clock's, goes through `submitSitting` in core.

**Every written question carries a marking scheme**, which is what the grader
marks a written answer against (without one, the model answer alone). An upload
drafts one per written row beside its similar questions (`draftMarkingSchemes`,
built on the row's own answer, fitted to its marks by `fitScheme`), and the
paper editor's **Generate marking scheme with AI** writes one row's, or every
missing one (`POST …/marking-schemes`, teacher and platform). An MCQ never has
one (`lacksMarkingScheme`). A similar question's drafted scheme is fitted to its
marks the same way (`normalizeSimilarDraft`), never dropped, because tries 2
and 3 are marked against it.

**Tries 2 and 3 show a similar question, not the same one again.** A sitting's
`journey` is fixed when it starts: new code sets `SIMILAR_QUESTIONS`
(`NEW_SITTING_JOURNEY`) at every create; the column's default stays
`SAME_QUESTION`, so a sitting an old instance creates mid-deploy, or one from
before, runs the flow that code can serve. On
the new journey a wrong try opens the next inside `finalizeAttempt`, recording in
`LadderRung` a member of the paper question's `QuestionVariantGroup`; help follows
every try, right or wrong (tips, then theory and explanation, then scaffolding);
buckets and marks are unchanged. Similar questions are drafted by AI while an
upload is read, with one system prompt per subject per class in
`packages/core/src/ai/subject-prompts/`, and published into a group with their
row. `questionId` on an attempt, result or card is always the PAPER's question;
`Attempt.servedQuestionId` is the question the answer answers. See
`docs/attempt-journey`. The Pink rung's AI scaffold of a question with a
picture is written looking at it, and a step may show a visual — the question's
picture again, or illustrations drawn for it (one, or a pair to compare) by
`drawScaffoldPictures` in the `scaffold-pictures` worker, once per question,
kept as the question's workspace's pictures. Drawn pictures are originals, so
no licence travels with them; a visual that names a choice is dropped.

**A question bank sits beside the papers, and the two are separate.** The
platform console's Question bank publishes CWY's questions with no paper: a
`CustomPaper` with `kind: 'BANK'` (only `isGlobal` — `custom_paper_kind_chk`),
staged from a PDF read like a past paper's or from a sheet (CSV or a
spreadsheet paste, `apps/web/src/lib/questionSheet.ts`, through the roster
imports' tokenizer), reviewed in the past papers' editor, and published by the
same route — no `Paper`, no exam year, every row under a real sub-topic. A
student's Practice → Question bank is CWY's offered questions plus the school's
questions on papers set for a class they are in NOW; `loadStudentBank`
(`apps/api/src/lib/questionBank.ts`) is the one definition, and it never lists
a similar question (`SIMILAR_QUESTION_TAG`). Practising starts a `qbank_`
practice sitting on the exam ladder (`startPracticeSitting`, shared with
practice by topic), so it counts to mastery. A question whose answer is
withheld (`questionsWithAnswerWithheld`) is listed but locked — a teacher's
paper's until the student submits that paper. A `qbank_` paper is started only
from the bank and read only through its own sitting, because it can carry one
class's questions.

**Each paper question carries three YouTube videos** (`Question.videos`,
`QUESTION_VIDEOS`), found while the upload is read (`withVideos` in the
extraction worker, `findQuestionVideos` in `@cwy/utilities`), reviewed in the
editor and shared by the question's similar questions. Of a search's relevant
candidates, `pickVideos` keeps the most watched, the newest still widely
watched, and the best of both — from one `search.list`, so three cost the
quota that five did. They unlock with the help after try 2 and play
in `YouTubePlayer`, which stops before YouTube's end screen of recommendations —
never a plain `<iframe>` embed. A sitting spends no YouTube quota. See
`docs/YOUTUBE_VIDEOS.md`.

**A question can carry pictures** (`Question.images`): the figures it cannot be
answered without, and — when its choices are pictures — one per option
(`option`). They are part of the question, not help, so they ship from the
first try. A row stores object keys under `question-images/`, never URLs: the
editor asks for URLs (`/uploads/question-image-urls`, or the platform's own),
and every route that serves a question to a student passes it through
`withPictures` (`apps/api/src/lib/questionImages.ts`) after stripping it. A save
accepts only the workspace's keys and CWY's (a bank question's figure). A draft
keeps what each picture was cut from (`source`), so a crop can be drawn wider
again; publishing drops it, because a whole page is never a student's to see.
The paper reader reports where each figure is printed (`figures`: page and
box), and the extraction worker cuts each one out of the rendered page
(`withFigureCrops`; pdfjs-dist on @napi-rs/canvas, loaded on first use). The
reader's box is only a hint: the cut is built from the shapes mostly inside it
(`figureBounds`), so a clipped outline comes back whole and a line of text the
box grazed stays out. What could not be cut stays in `figures`, and the editor
names its page. A paper read before figures were cut — or whose figures could
not be cut then — gets them from **Find pictures in the paper** in the editor
(`POST …/figures`, a `find-figures` job on the custom-paper queue,
`processPaperFigures`): rows with no picture and no figure noted are shown to the
finder (`findPaperFigures`, the reader's own figure rules, `FIGURE_RULES`), then
everything known is cut, and only pictures are written back onto the rows as
they stand. A similar question shows its row's figure only when its text refers
to one (`refersToFigure`) — unless it has a picture of its own
(`SimilarQuestionItem.images`). A question whose task is to recognise what its
picture shows ("identify the asana") cannot be asked again with that picture,
so drafting may describe a new one (`pictureBrief`), which
`drawSimilarPicture` draws with `OPENROUTER_IMAGE_MODEL` in the figure's style,
stored as the workspace's own key (`questionPictureStore`). An MCQ is then
answer-checked looking at the drawn picture; one whose picture cannot be drawn
or whose check disagrees is dropped, and a picture is stored only once its
draft has passed. Never for a diagram whose numbers or labels decide the
answer — a drawn picture cannot be trusted to print a length. With a picture of
its own a similar question may share its row's words and options
(`similarQuestionProblem`). When every choice of a row is a picture
(`FigureMedia.choicePictures`), its similar questions' choices are pictures
too, under the row's own labels: the row's pictures asked about another way,
or — for a question that asks which picture shows a named thing — one new
picture per choice (`choiceBriefs`), drawn and answer-checked the same way. A
choice's text is then never the model's, which would name the answer.

The curriculum is a six-level tree — **Board · Academic year · Grade · Subject ·
Unit · Chapter · SubTopic** — owned by CWY and _selected from_ by each school.
Every node carries two dotted keys, and which one you want is the whole design:
`key` includes the year and is what an upsert targets, so seeding or re-running
an authoring step converges instead of duplicating; `conceptKey` omits it and is
what content is tagged with, so a second year's tree built from the same concepts
reads the same question bank. Both are built by `curriculumKey()`/`conceptKey()` in
`@cwy/config`, and written by `syncCurriculum()` in `@cwy/db`. Nowhere else.

**The UI vocabulary and the code vocabulary differ on purpose at the bottom two
levels.** A `Chapter` is shown to every user as **Topic**, and a `SubTopic` as
**Sub-topic** (hyphenated). Schools and students say topic; the schema says
chapter, and renaming the model would cost a migration, a wire-contract change
to `CURRICULUM_LEVELS`, and every seed JSON, for nothing anyone sees. So the
identifiers, columns, routes (`/curriculum/chapters/:id/subtopics`) and the
`'CHAPTER'` / `'SUBTOPIC'` level values all keep the old names — do not "fix"
the console back to Chapter. Only display strings carry the new words. Be aware
that a few student and report surfaces already had it both ways before this:
`topicId`, `topicName` and `/reports/:id/topic-wise` mean a CHAPTER, not a
subtopic. That is now the consistent reading, but it is the one place where a
`topic*` identifier is not a mistake.

The platform is **multi-tenant**. Every mutable product record belongs to a
`Tenant`: either the one seeded `FIRST_PARTY` workspace (CWY's own B2C product at
the root domain) or a `SCHOOL`. A URL selects a login surface and a tenant hint;
it never grants a role. See `docs/MULTI_TENANT_ARCHITECTURE.md`.

Design detail and local setup live in `docs/ARCHITECTURE.md`; what was migrated
and why in `docs/MIGRATION.md`. The
curriculum taxonomy's reasoning — including the parts deliberately NOT built —
is in `docs/CURRICULUM.md`; read its status header before treating any schema in
it as current.

## Skills

Task-specific playbooks live in `.agents/skills/`. Load the matching one before
starting — they carry the traps this file only summarises.

| Skill                | Use it when                                                                            |
| -------------------- | -------------------------------------------------------------------------------------- |
| `add-api-endpoint`   | Adding or changing an HTTP route, or reviewing its authorization                       |
| `add-background-job` | Adding a queue, cron or worker consumer; debugging a job that runs twice or not at all |
| `change-db-schema`   | Touching `schema.prisma`, writing a migration, or a Prisma type error                  |
| `work-on-ai`         | Editing prompts, guardrails, grading, OCR, doubt, tutor or paper solve                 |
| `add-web-feature`    | Any page, component, hook or style in `apps/web`                                       |
| `verify-changes`     | Before calling anything done                                                           |

## Architecture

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
                        └──► BullMQ / Redis ──► apps/worker ──► Gemini · YouTube · Resend · PostgreSQL / S3
```

| Path                 | Role                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`           | HTTP API, Better Auth, authorization, synchronous domain work, interactive AI, BullMQ producers, SSE. Port `4000`. 24 routers, 154 endpoints. |
| `apps/worker`        | BullMQ consumers: grading, reports, paper extraction, notifications, study plans. **No port, no product traffic.**                            |
| `apps/web`           | React/Vite client. Port `3000`. A future mobile client uses the same contracts.                                                               |
| `packages/config`    | Env validation, constants, logger, and the Zod API/job contracts under `src/contracts`.                                                       |
| `packages/db`        | Prisma schema, migrations, shared client.                                                                                                     |
| `packages/core`      | Framework-independent domain logic. `src/ai` holds the OpenRouter gateway, prompts, guardrails, grading.                                      |
| `packages/utilities` | Small adapters: `queue` (BullMQ), `storage` (S3), Redis, caches, job status.                                                                  |

Dependency order is `config → db → utilities → core → apps`, and nothing else.

## Rules that are load-bearing

Violating any of these has broken something real.

1. **Never send answer keys to the client pre-submission.** `Question.options` is
   display text and ships by design; `correctOptionIdx` and `correctAnswer` are
   the answer key and are stripped on the way out. Exam delivery additionally
   strips all nine learning-support fields (`ASSIST_FIELDS`) — hints and re-teach content appear
   only as the attempt ladder unlocks them. Use `stripQuestionForExam()` or
   `stripQuestionAnswerFields()` from `@cwy/core`.

   A try's help is read from the question that try showed, and its worked
   solution (`workedExamples`) goes only when that question will not be asked
   again in the sitting — `revealedFields()`, built by `supportPayloadFor()`.
   It once went with the second try's help, before the third try at the same
   question; an upload's one-line explanation once carried it into `theoryRef`.
   A similar question is served only once its try is open
   (`GET /student-papers/:spId/rungs/:questionId`), and answer withholding
   (`access.ts`) treats a question's whole group as on its paper.

2. **Authentication is not authorization.** The session proves WHO someone is.
   What they may do comes from their `TenantMembership` in the resolved tenant,
   read fresh per request — never from the session's cached copy, because Better
   Auth caches additional fields in a signed cookie for five minutes and a stale
   `mustChangePassword` locked students on a screen they had already completed.

   Ask `can(ctx, capability)` from `@cwy/core`; never compare roles in a router.
   A capability is NECESSARY, NOT SUFFICIENT — pair it with the relationship
   check for the resource (roster membership, subject assignment, ownership) and
   re-load the row WITH `tenantId` in the query, so a leaked id from another
   workspace is never found at all.

   Two things that no longer exist, and must not come back: `role === 'ADMIN'`
   as an all-data bypass, and `teacherTeachesStudent()`, which inferred a roster
   from paper history. A platform super admin is **not** an implicit admin of
   every school — tenant data requires an explicit audited support action.
   That action is `requireTenantContextOrSupport`, mounted on the
   `/tenant-admin` router and nowhere else: a super admin sending a SCHOOL's
   slug there acts with no membership (`req.supportAccess`), and the school's
   activity log gets a `SUPPORT_ACCESS` row per operator per half hour. Never
   mount it on a router that reads papers, attempts or reports. Five teacher endpoints once shipped without an ownership check — assume a new
   one is missing it until you have looked.

3. **Assessment writes are idempotent.** Each has a natural unique key and upserts
   on it: `Attempt(studentPaperId, questionId, attemptIndex)`,
   `QuestionResult(studentPaperId, questionId)`,
   `TaskCard(tenantId, studentId, questionId)`, `PracticeResult(sessionId,
questionId)`, `Homework(tenantId, paperId, studentId)`,
   `Notification.dedupeKey` (tenant-prefixed),
   `DailyStudyPlan(tenantId, studentId, dayKey)`,
   `WeeklySheet(tenantId, studentId, weekKey)`,
   `LadderRung(studentPaperId, questionId, attemptIndex)` (first write wins, so a
   retried grade never re-picks a try's question). A retry, a double-click and a
   cron re-run must all be safe.

   Keys that already carry a `studentPaperId` or `sessionId` need no tenant
   component — those are globally unique cuids permanently bound to one
   workspace. Keys built from a `studentId` do, because a person is not.

4. **The worker is the system of record for assessment outcomes.** Finalization
   lives in `packages/core` and is called from the worker. A re-delivered job must
   short-circuit on already-done state — re-running `finalizeAttempt` resets the
   task card's SM-2 schedule and silently corrupts the student's review queue.

5. **A teacher's scope is per classroom, never school-wide.**
   `ClassroomTeacherScope(classroom, membership, subject, unit?)` is the only
   answer to what someone teaches. A null `unitId` means the whole subject, and
   is deliberately not the same as a row per unit — "all of Mathematics" has to
   keep meaning all of it when next year's syllabus adds one. Postgres treats
   that NULL as distinct from every other NULL, so the unique index constrains
   the per-unit rows ONLY: deduplicating whole-subject rows, and absorbing unit
   rows into one, is the route's job and cannot be delegated to the index.

   The rule this replaced, `TeacherAssignment(membership, subject)`, could only
   say "Priya teaches Mathematics somewhere in this school", which does not
   answer who may set a paper or read its results. Staff creation MAY say what a
   teacher takes (classroom · subject · units) and which class they look after,
   but it writes those into `ClassroomTeacherScope` and `Classroom.classTeacher`
   through the same normalization the classroom editor uses
   (`writeTeacherClasses` / `normalizeScopeRows` in `packages/core/src/tenancy`)
   — there is still no school-wide record of what anyone teaches. The staff
   form's **Subject teacher** / **Class teacher** ticks are the form's alone
   (`apps/web/src/lib/teacherDuties.ts`): a subject teacher IS someone with scope
   rows, a class teacher IS a classroom's `classTeacher`, and unticking one sends
   it empty. Do not add a role column or flag for either — it would be a second
   answer to "what may they read" that drifts from the rows.

   A paper is set FOR a classroom, and read by its author, that classroom's
   teachers of that subject, that classroom's **class teacher** (every subject —
   a relationship to the room, not a role), and the school admin. Students see
   it only if they are enrolled in that class. A class teacher also adds
   students to, and resets passwords in, their own class whatever the school's
   teacher toggles say (`manage:class-roster` + `isClassTeacherOf*`).

   **Accounts CWY creates are CWY's.** A membership with
   `provisionedByPlatform` (a school's first admin, anyone CWY adds through
   support or the platform console) cannot be suspended, removed, re-roled or
   reset from inside the school — only through `req.supportAccess` or the
   platform routes. **Boards are CWY's too**: a school's `TenantBoard` rows are
   written only by `setTenantBoards()`, and its curriculum selection and
   classrooms are refused under any other board.

   **`COUNSELLOR` is not creatable.** It is absent from `PLATFORM_STAFF_ROLES`
   and from `createStaffBody`, so neither console can make one: the role has no
   console, no capability worth granting and no screen it is the answer to, so a
   new one would be an account whose only affordance is a roster it cannot act
   on. The `MembershipRole` enum value **stays**, and every read, display and
   password-reset path still handles it — dropping it would be a destructive
   migration that orphans any membership already issued. Do not "finish" the
   removal by deleting the enum value, and do not re-add it to a creation list
   without giving it a console first.

6. **Tenancy is enforced in the data, not just the URL.** Unique keys carry the
   tenant wherever the same student can act in two workspaces — most importantly
   `TaskCard(tenantId, studentId, questionId)`, without which finalizing an
   attempt in one workspace resets an SM-2 schedule earned in another. The same
   applies to cache keys, notification dedupe keys, synthetic session ids and S3
   prefixes. A key that omits the tenant is a cross-tenant read waiting to
   happen: the teacher-overview cache, keyed on `paperId` alone, served one
   school's roster to another for five minutes at a time.

7. **Express never proxies or base64-encodes a file body.** All transfer is
   presigned URLs directly between client and S3. The API validates ownership,
   content type and size, then **chooses** the key — it never accepts one from the
   client. Keys are student-scoped (`scans/{userId}/…`) and the prefix check
   **is** the ownership check. Class books are the one category owned by a
   classroom rather than a person (`books/{classroomId}/…`, `bookKey()`), and
   registering one checks the key against the classroom in the path.

8. **AI calls are bounded.** Input clamped before the prompt is built, output
   tokens capped, retries finite, quota errors never retried. Guardrails run on
   both input and output, and a guardrail trip routes to manual review — it never
   fails a student. **System prompts are verbatim**: `guardrails.ts` fingerprints
   them, so rewording one silently disables a check.

9. **Packages must not open sockets or start processes at import time.** Redis
   connections, BullMQ queues and the S3 client are lazy accessors. The old
   codebase violated this and a route file had to duplicate a helper rather than
   import it, purely to avoid dragging a queue construction along.

10. **Prisma migrations only** — `pnpm db:migrate` locally, `pnpm db:deploy` in CI.
    No manual DDL. Migrations are expand/contract so a rolling deploy is safe.

11. **No writes from `useEffect`.** StrictMode double-invokes effects, so a write
    from one fires twice. Enforced by two `no-restricted-syntax` rules in
    `eslint.config.mjs`.

12. **The browser imports `@cwy/config/contracts`, never `@cwy/config`.** The root
    entry reads `env` and would pull secrets and Node built-ins into the bundle.

13. **A rule, a table or a policy is defined once.** Not a style preference — in
    this codebase the second copy is what breaks, because the copies drift and
    nothing fails loudly when they do. Before adding a constant, a MIME list, a
    threshold or a block of prompt text, grep for it; if it exists, import it or
    derive from it. Real instances:

    - The upload allowlist lives once in `UPLOAD_CONTENT_TYPES`. `ai/media.ts`
      **inverts** that table to resolve a key's content type. When it kept its own
      copy, a format could be accepted at upload and then rejected at grading.
    - Every injection guard is built by `injectionGuard()` in `ai/prompts.ts`, so
      each ends in one fingerprinted sentence. They were once written out per
      surface; the paper guard got reworded to say "contained in the PDF" and
      silently fell out of the `guardrails.ts` leak check — the exact failure the
      verbatim-prompts rule above warns about. A parity test now asserts every
      prompt carries it.
    - What separates a light hint from a strong one is defined once in
      `HINT_LADDER_RULES`, shared by the grader, the paper solver and the MCQ
      backfill. A student can meet all three on consecutive rungs of one question,
      so they have to mean the same thing.

    - An answer is read against the question it answered. `Attempt.submittedAnswer`
      is an option index or a reply to `Attempt.servedQuestionId` — a similar
      question at tries 2 and 3 — never to `questionId`, the paper's. Common
      errors, a card's "your answer" and the review queue key on it.

    The corollary matters as much: when you change behaviour, delete the path it
    replaced. Don't leave the old one reachable "for tests" — `solvePaper` carried
    a dead `rawText` branch that no caller and no test ever used, and it made the
    live code read as though text extraction were still supported.

## Commands

```bash
pnpm install
pnpm dev               # web :3000, api :4000, worker headless
pnpm db:migrate        # create + apply a migration locally
pnpm db:deploy         # apply existing migrations
pnpm db:seed           # curriculum, question bank, papers — content only
pnpm db:seed:syllabus  # the curriculum tree only — run THIS on an installation in
                       # use. It fills the subjects that installation already has
                       # and never creates, renames, re-orders or deletes one (the
                       # list is the operator's); the full seed re-creates bundled
                       # questions, and a deleted question takes students' results
                       # and review cards with it
pnpm typecheck && pnpm test && pnpm lint
```

Local infrastructure is native, not containerised:

```bash
brew install postgresql@16 redis
brew services start postgresql@16 && brew services start redis
createdb cwy
```

**There are no seeded accounts and no fixture school.** `pnpm db:seed` writes
content and nothing else: the curriculum tree, the question bank, the papers, and
the first-party workspace's selection of that curriculum. It creates no people.
This is what lets it run against a live installation — it adds syllabus without
touching a roster.

Everything person-shaped is bootstrapped or created through the product:

| What                         | Where it comes from                                        |
| ---------------------------- | ---------------------------------------------------------- |
| The `cwy` first-party tenant | `ensureFirstPartyTenant()`, on every API boot              |
| The platform super admin     | `ensureBootstrapSuperAdmin()`, from env, on every API boot |
| A school                     | the super admin creates it in the platform console         |
| Staff and classrooms         | the school admin, in the school console                    |
| Students                     | a roster import, or self-signup in the B2C workspace       |

Both bootstraps run before the API binds its port, and a failure there stops
startup rather than serving traffic nobody can administer. So a fresh local
environment is: migrate, seed, start the API, sign in at `/staff` as the
configured super admin, and build the workspace the way an operator would.

**Two entrances per workspace, and the split is the identifier — not the role.**
Students sign in with a school-issued ID, so they get their own door; everyone
else signs in with an email, so they share one:

| URL                       | Who                                                         |
| ------------------------- | ----------------------------------------------------------- |
| `/login`, `/school/:slug` | students                                                    |
| `/staff`                  | teachers, school admins, and platform operators at the root |

There is deliberately no `/admin` login. An admin is staff, the form asks for the
same email and password either way, and a second address for one credential only
ever meant a school admin who typed `/staff` — the address on every other staff
instruction — met a page that looked like the wrong door.

`/admin` and `/teacher` are **consoles, not entrances**. Signed out, either one
redirects to `/staff` and is remembered, so sign-in lands where the person was
going. Signed in, a console belonging to someone else answers "not found" rather
than redirecting. The mapping from role to console lives in `surfaceForRole()`,
and the mapping from console to entrance in `LOGIN_PATH` — both in `apps/web`,
each defined once.

A school is created with its **boards** (`TenantBoard`, set by CWY only — a
school cannot choose or change one), and gets every grade CWY teaches under each
board at once. It then _follows_ CWY's tree: a topic the
platform adds later reaches every school on that board — and the first topic of a
grade CWY did not teach before brings that grade to every school on the board,
because no school can have unticked a class that had no syllabus. Both moments live in
`packages/db/src/offerings.ts` and nowhere else.

**The academic year cannot be changed from either console.** The platform's
Curriculum → Open next year / Make current and the school's Academic year →
Start next year were taken out, with their routes (`POST /curriculum/years`,
`POST /curriculum/years/:id/activate`, `/tenant-admin/academic-year`) and the
rollover behind them. Do not bring them back without a decision to. A school's
year is still `Tenant.currentAcademicYearId`, set when the school is created
and read through `academicYearOfTenant()` in `@cwy/db` — never
`getActiveAcademicYear()` in a tenant-scoped read. The column stays because
every "this year" read depends on it. A school that moved years before the
removal keeps its earlier classes archived and read-only (every write against
an archived classroom answers 409), and teachers still read them with the
console's year switcher (`?year=`).

The school console is ordered the way a school is actually set up, because each
step reads the one above it: **Curriculum** (untick what you skip) → **Staff** (add
the people) → **Classrooms** (board · grade · section, and which subjects each
teacher takes here) → **Students** (import `name, class code, admission number`
and, optionally, a roll number). The class _code_ — `cbse-grade-10_a` — is what
an import names; it carries the board because a workspace can run two. The
third column is the student's **admission number**: their sign-in ID, unique
within the school under `normalizeLoginIdentifier()`, and their **first
password** (`studentTemporaryPassword()`), which a reset sets again. Nobody
types or generates a student password. At first sign-in `mustChangePassword`
makes them choose their own, held to `PASSWORD_RULES` — at least 12 characters
with a special character — with a strength bar beside it; the same rule and bar
apply wherever anyone chooses a password. The roll number is for class lists
and reports only, never for signing in. A generated
`<first>.<last>@<slug>_<roll>` form was built and then reverted at the user's
request — do not reintroduce it.

**A student's name and admission number are fixed once entered.** The roster edits
only the roll number and a parent's email (`updateStudentBody` is strict), and a
school student cannot rename themselves either (the Better Auth before-hook refuses
`/update-user`). The school setting that once allowed it, `Tenant.studentsMayEditOwnName`,
is retired: nothing reads or writes it, and its column awaits a contract migration.
Class and section change only by **moving** the student to
another class — `POST /tenant-admin/students/move`, written by
`placeStudentInClassroom()` in core, which an import's re-enrolment uses too: the
old place ends, board · grade · section follow the new class, and a grade change
opens a `PROGRESSION` scope period. An admin moves anyone; a class teacher moves
their own class's students, from **My class** in the teacher console.

**A move waits for a test in progress.** Moving a student who is sitting a paper
of the class they are leaving would lock them out of it half-way, so the route
writes a `ClassMoveHold` instead (`holdClassMove()` in
`packages/core/src/tenancy/classMoves.ts`) and moves everyone else at once.
Submitting that paper starts `CLASS_MOVE_GRACE_SECONDS` (two minutes): the report
screen shows the countdown, and a delayed `class-moves` job applies the move at
`effectiveAt`, whether or not the screen is open. A once-a-minute sweep is the
fallback, and also releases a hold whose test was abandoned. `applyClassMove()`
claims `appliedAt` before writing, so the job, the sweep and the student's own
`GET /me/class-move` cannot apply one move twice. While a hold is open the old
class starts the student on nothing new. A later move that happens at once
cancels the hold.

**A class's papers are that class's record.** A student who has moved on can no
longer open or list sittings of papers set for it (`studentInClassroomNow()`, read
by `canAccessPaper` and the exam router's `loadOwnedSession`) and starts afresh in
the new class; that class's teachers keep them (`staffTaughtStudentInClassroom()`)
and find them in **Past records** (`GET /teacher/past-records`). Nothing is
deleted.

The super admin reaches the same four screens for any active school from the
platform console — **Schools → Manage** (`/admin/schools/:slug/*`). Those routes
render the school console's own pages; the API client attaches the school's slug
to `/tenant-admin` calls made from under that path, and only those.

A school's curriculum selection is **enforced**, not advisory: the student
pickers (`/subjects`, `/topics`, `/subtopics`, practice, scaffold) read through
`offered*Where()` in `packages/db/src/offerings.ts`. Sub-topics are selected by
_exclusion_ (`TenantSubTopicExclusion`), so a sub-topic CWY adds later still
reaches every school offering its topic. The first-party workspace sees the
whole tree. Both see ONE year — the workspace's own — or a school with
offerings in two years lists every topic twice.

A URL never carries a role, and neither does a form: `/staff` asks for an email and
nothing else. A person holds exactly one role per workspace, `GET /me` reports it,
and the console they land in comes from that membership.

The platform super admin comes from `PLATFORM_SUPER_ADMIN_EMAIL` /
`PLATFORM_SUPER_ADMIN_PASSWORD`, reconciled into Better Auth on every API startup:
rotating the secret plus a restart is the whole rotation procedure. It signs in at
`/staff` like every other staff member, and on a fresh installation it is the only
account that exists.

## Conventions

- TypeScript, ESM (`"type": "module"`), strict mode.
- `packages/*` are **source-only** — their `exports` point at `./src/*.ts` with no
  build step. `apps/api` and `apps/worker` bundle with `tsup`, `apps/web` with
  Vite. This is what avoids appending `.js` to every relative import.
- Every API response uses `{ success, data?, error? }`. Never a bare object, and
  never a stack trace or internal message to a client.
- Request bodies and job payloads are Zod-validated at the boundary using the
  schemas in `packages/config/src/contracts`, so a form and its endpoint cannot
  drift.
- Prettier: single quotes, semicolons, width 100, trailing commas.
- Comments explain **why**, not what. The codebase is written this way; match it.

## Design system

`apps/web` follows the CWY design system — `src/styles/tokens.css` plus the
primitives in `src/components/ds/`. The parts that are easy to break:

- The **five-bin mastery ramp** is the core visual language: Green (mastered
  fast, 100%), Purple (mastered slow, 100%), Blue (2nd attempt, 50%), Orange (3rd
  attempt, 25%), Pink (unsolved, 0%). Each bin has `-bg` / `-border` / `-text` /
  `-deep` stops. Bins are capitalised proper nouns in copy.
- Palette: forest `#2E4A1C`, lime `#C0DD97`, paper `#F7F6F2`, mint `#9FE1CB`. The
  `slate-*` ramp is re-skinned onto it, so `slate-900` **is** forest.
- Tailwind 4: the theme is an `@theme` block in `globals.css`. There is no
  `tailwind.config.js`.
- Flat only — no gradients, photos or textures. Shadows on floating elements only.
  Hairline `1px #E2E0D8` cards at radius 14px.
- `globals.css` sets `html { font-size: 112.5% }`, which scales every rem-based
  spacing value. Do not remove it.
- Motion 120–180ms, with one exception: the 600ms 3D task-card flip.
- Deliberately icon-light; the bin dots are the iconography. Sentence case,
  Indian-English exam vocabulary.

## Retired — do not reintroduce

Keycloak (its realm JSON, admin client, and the hand-rolled 6-digit Redis OTP),
the Python FastAPI AI service, Socket.IO, LocalStack and `S3_ENDPOINT`, Appwrite,
the `whisper-grade` queue and audio stub, `prom-client` and `/metrics`, WhatsApp
and FCM delivery, Puppeteer PDF rendering, `multer`, Terraform/ECS, and
`INTERNAL_API_TOKEN`.

**One AI gateway: OpenRouter.** Every AI surface uses `OPENROUTER_API_KEY`
through `packages/core/src/ai/providers/openrouter.ts`. `OPENROUTER_MODEL`
defaults to `google/gemini-3.6-flash` for grading, multimodal paper parsing,
doubt solving and content drafting. The two student tutors use
`OPENROUTER_TUTOR_MODEL` (default `openai/gpt-6-astra`) with `medium` reasoning
through the same gateway. Tutor token and timing limits live in `TUTOR_AI_LIMITS`;
the browser's request timeout covers the server's full retry budget.
The super admin's **Handwriting reader** (`/admin/handwriting`,
`routes/platformHandwriting.ts`, `readHandwriting` in core) reads the
handwriting in an uploaded picture with the model the operator chooses
(`HANDWRITING_READERS`): by default `scan`, the exam's own answer-scan model
(`ANSWER_SCAN_MODEL`), so a reading is what a student's scan would get; or
`handwriting`, a lighter one for comparison only, never used on a student's
answer (`OPENROUTER_HANDWRITING_MODEL`, default
`google/gemini-3.5-flash-lite`). The client names a reader, never a model
(`handwritingModel()` maps it). It grades and keeps nothing — the picture is
deleted once read. The picture is an upload or a photo from the device's camera
(`CameraCapture`: asked for only when the operator presses Start, stopped when
the view goes, HTTPS or localhost only); each photo goes through the same
presign → read, and the visit's readings are listed in the tab's memory only.
Do not add direct provider clients or fall back to legacy Gemini/OpenAI keys.
The OpenAI SDK is the compatible HTTP client; all requests go to OpenRouter.

**One mail service: Resend**, for password resets and verification (the API's
`lib/email.ts`), student and parent notifications, and staff mail (the
worker's). Staff mail is a teacher's daily review reminder, a class teacher's
and a principal's Monday summaries, and the super admins' alerts (mail that
failed; a school created) — `jobs/staffMail.ts`, claimed on
`StaffEmail.dedupeKey` before sending exactly as `Notification` is. The review
reminder counts with `answerReviewScopeFor` in core, the same rule as the review
queue's screen. A school-issued placeholder address (`isInternalEmail`) is never
mailed. Better Auth swallows send failures, so both senders count them
(`recordMailFailure`), and the API checks at start-up that `EMAIL_FROM` is on a
verified Resend domain (`checkMailSender`) — a one-letter typo there once
silently stopped every reset.

## Working with the old repository

`../CWY` is the pre-migration source. It is **read-only** — never modify it. It is
useful for archaeology (why a rule exists, what a screen used to do), but it is not
the current design: it predates Better Auth, SSE, presigned uploads and the
current AI surface.
