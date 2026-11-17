# Attempt journey: implementation plan

> **Status: proposed, not built** (2026-11-17). Read [README.md](./README.md) first:
> it sets out what changes for a student and lists the decisions this plan assumes
> (each assumption below names its decision number). Load the matching skill before
> each step: `change-db-schema`, `add-api-endpoint`, `add-background-job`,
> `work-on-ai`, `add-web-feature`, and `verify-changes` before calling any step done.

## The idea that keeps this small

`questionId` keeps meaning **the paper's question** everywhere it means that today:
`Attempt`, `QuestionResult`, `TaskCard`, `QuestionTiming`, the SSE events and every
report. We add one fact, **which question was shown at each try**, and leave the ladder
alone. `assignBin`, the marks, `finalizeAttempt`, `closeOpenLadders` and every
idempotency key from rule 3 keep working unchanged.

Three things change:

1. **What a try shows.** Try 1 shows the paper's question. Tries 2 and 3 show a similar
   question, chosen by the server when that try opens.
2. **When help opens.** After every graded try, right or wrong, and taken from the
   question that try showed.
3. **The few readers that interpret `Attempt.submittedAnswer`.** An option index
   only means something against the question it answered, so these readers must use
   the shown question, not the paper's.

## 1 · Data model (expand first)

All additive, so a rolling deploy is safe (rule 10). The contract step is in § 10.

```prisma
/// Questions interchangeable as tries 2 and 3 for one another. The group holds
/// no attributes of its own: what makes members "similar" lives on the questions
/// and is checked by ONE function, `assertSimilar()` (§ 2), so it cannot drift.
model QuestionVariantGroup {
  id        String     @id @default(cuid())
  createdBy String
  questions Question[]
  createdAt DateTime   @default(now())
  updatedAt DateTime   @updatedAt
}

model Question {
  // …existing fields…
  variantGroupId String?
  variantGroup   QuestionVariantGroup? @relation(fields: [variantGroupId], references: [id], onDelete: SetNull)

  @@index([variantGroupId])
}

/// Decided once per sitting, at start, so a paper in progress at the
/// switch-over finishes on the flow it began with (decision 9).
enum AttemptJourney {
  SAME_QUESTION
  SIMILAR_QUESTIONS
}

model Tenant {
  // Set by CWY only, like boards, from the platform console.
  attemptJourney AttemptJourney @default(SAME_QUESTION)
}

model StudentPaper {
  journey AttemptJourney @default(SAME_QUESTION)
  rungs   LadderRung[]
}

/// What a sitting showed at each try of a paper question. First write wins,
/// as with QuestionTiming: a reload or a double-click never re-picks.
model LadderRung {
  studentPaperId   String
  questionId       String // the paper's question
  attemptIndex     Int // 1–3
  servedQuestionId String // the question shown at this try
  openedAt         DateTime @default(now())

  studentPaper StudentPaper @relation(fields: [studentPaperId], references: [id], onDelete: Cascade)

  @@id([studentPaperId, questionId, attemptIndex])
  @@index([servedQuestionId])
}

model Attempt {
  // Expand: nullable, backfilled to questionId. Contract (§ 10): NOT NULL.
  servedQuestionId String?

  @@index([servedQuestionId])
}
```

**Why the attempt carries `servedQuestionId` when `LadderRung` already has it.** They
record different facts. The rung records what was _offered_, which a student may never
answer, because they can submit the paper first. The attempt records what an answer
_answers_, and every reader in § 5 filters attempts by it. The route copies the value
from the rung and refuses a mismatch, and both rows are write-once, so the two cannot
drift.

**Backfill**, in the expand migration: `UPDATE "Attempt" SET "servedQuestionId" =
"questionId"`. Existing sittings need no `LadderRung` rows, because a `SAME_QUESTION`
sitting shows the paper's question at every try.

**Group membership rule** (tenancy, rule 6): a GLOBAL question groups only with GLOBAL
questions, and a TENANT question only with questions owned by the same tenant. A school
therefore never extends a CWY group, and one school's similar questions are never
served to another.

## 2 · Core (`packages/core`)

### `binAssignment.ts`

- **Buckets: unchanged.** Same switch, same marks, same `DUE_OFFSET_MS`.
- **Help after every try.** Replace `SupportTier` (`HINTS` | `CONTENT`) and
  `supportAfterWrongAttempt()` with one table, defined once, keyed by try:

  ```ts
  export type RungHelp = 'TIPS' | 'TEACH' | 'SCAFFOLD';

  /** Help shown AFTER a try is graded, read from the question THAT try showed. */
  export const RUNG_HELP = {
    1: { help: 'TIPS', fields: ['tipsText'] },
    2: { help: 'TEACH', fields: ['theoryRef', 'workedExamples', 'videoRef'] },
    3: { help: 'SCAFFOLD', fields: [] }, // served by the scaffold routes
  } as const;
  ```

  `assignBin` takes the sitting's `journey`. Under `SIMILAR_QUESTIONS`, `support` is
  set on every graded try, right or wrong (decision 3). Under `SAME_QUESTION`, today's
  wrong-only mapping stays, minus `workedExamples` (§ 10, step 1). `strongHintText`
  drops out of both, because TEAM retired the strong hint.

- **Scaffold rule.** `activateScaffold` becomes `attemptIndex === 3 || bin === 'PINK'`
  under `SIMILAR_QUESTIONS` (decision 6), and stays `bin === 'PINK'` under
  `SAME_QUESTION`.

### `variants.ts` (new)

- `assertSimilar(a, b)` is **the** definition of "similar but not the same": same
  sub-topic, type, difficulty (null equals null), `maxMarks`, `allocatedSeconds`, board
  and grade, plus the membership rule from § 1. Linking calls it, and its test is the
  specification.
- `pickVariant({ tenantId, studentId, studentPaperId, questionId, attemptIndex })`.
  The pool is the group's members that are:
  - visible to the tenant,
  - of an enabled type (`isEnabledQuestionType`),
  - **not** a question of this paper,
  - **not** already shown in this sitting.

  Members the student has never met in this tenant come first (no attempt with that
  `servedQuestionId`, no `PracticeResult`, no `TaskCard`), then the least recently met.
  Ties break on a hash of `(studentPaperId, questionId, attemptIndex, id)`, so the pick
  is reproducible. An empty pool returns `null`, and the caller falls back to the
  paper's question (decision 2).

- `openRung(...)` re-checks the unlock inside the transaction (the previous try is
  graded wrong and not awaiting a teacher), then upserts the `LadderRung` with
  `update: {}`, so the first write wins.
- `visibleTo()` currently lives in `apps/api/src/lib/paperAuthoring.ts`. Move it down
  to `@cwy/db` so the API and `pickVariant` share one definition (rule 13).

### `finalizeAttempt.ts`

- Input gains `servedQuestionId`, written on the attempt's **create**. It is never
  updated: a re-graded attempt keeps the question it answered.
- `closeOpenLadders` writes the closing `SKIPPED` attempt with the served question of
  the try that was open, if one had been opened, and otherwise with the paper's
  question.
- `QuestionResult` and the `TaskCard` stay keyed on the paper's question (decision 7).

## 3 · API (`apps/api`)

| Route                                                                 | Today                         | Change                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /student-papers`                                                | Creates or resumes a sitting  | Stamps `journey` from `Tenant.attemptJourney` on create. A resumed sitting keeps its own                                                                                                                                                                                                                                   |
| `GET /student-papers/:spId`                                           | Session, attempts, results    | Adds `rungs`: each opened try 2 or 3 with its question, passed through `stripQuestionForExam()`, so a reload restores it                                                                                                                                                                                                   |
| **`POST /student-papers/:spId/questions/:questionId/rungs/:n`** (new) | —                             | Opens try `n` (2 or 3) and returns its question, stripped. 404 for a question not in the paper; 409 until try `n − 1` is graded wrong or while it awaits a teacher. Idempotent: the first write wins. Advances `QuestionTiming.lastEventAt`, so the try's time excludes the time spent reading help. Rate-limited per user |
| `POST /student-papers/:spId/attempts`                                 | Grades the paper's question   | Resolves the try's shown question (try 1: the paper's; tries 2–3: the `LadderRung`), answering 409 "Open the next question first" when there is none. Grades against **that** question's key, writes `servedQuestionId`, and returns `help` on every graded try                                                            |
| `GET …/support/:questionId`                                           | Opens after a wrong try       | Takes `?try=n`. Opens once try `n` is graded, right or wrong. Content comes from try `n`'s shown question                                                                                                                                                                                                                  |
| `GET …/theory`, `…/theory-hint`, `…/video-hint`                       | Open after a wrong second try | Open once try 2 is graded. `video-hint` reads the options of try 2's shown question; today it reads the paper question's, which would mismatch                                                                                                                                                                             |
| `GET …/scaffold`, `…/scaffold-steps`                                  | Open on `scaffoldActive`      | Same gate. Content comes from try 3's shown question, or the last opened one when the question closed by **Mark as unanswered**                                                                                                                                                                                            |

**Answer withholding** (`apps/api/src/lib/access.ts`). `questionInOpenSitting`,
`questionOnUnsatTeacherPaper` and `questionsWithAnswerWithheld` must treat a question
as "in" a paper when it, **or any member of its group**, is one of that paper's
questions. Withhold the whole group, not only the questions already shown. Otherwise
practice, which marks an MCQ on the spot, lets a student test every member of a group
before reaching tries 2 and 3.

The **teacher endpoints** that show a sitting's answers (review queue, one-student
view) read the shown question per try. Every existing ownership and roster check stays
exactly as it is (rule 2).

## 4 · Worker (`apps/worker`)

- `processAiGrade` loads the attempt, then grades against the question named by
  `attempt.servedQuestionId ?? attempt.questionId`: its key, marking scheme, prompt
  and media. The job payload (`aiGradeJobSchema`) and `aiGradeJobId` stay keyed on the
  paper's question, so re-delivery still short-circuits on done state (rule 4).
- Help on a right written answer: the grader returns an empty `hint` when the answer is
  right, so try 1's help falls back to that question's stored `tipsText`.

## 5 · Readers that interpret an answer

**Rule to add to AGENTS.md:** anything that reads `Attempt.submittedAnswer` reads it
against `servedQuestionId`, never `questionId`.

| Reader                        | Where                                                     | Change                                                               |
| ----------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------- |
| Common-errors tally and sweep | `packages/core/src/commonErrors.ts`                       | Filter and group wrong options by `servedQuestionId`                 |
| A task card's "your answer"   | `apps/api/src/routes/dashboard.ts`                        | The latest attempt whose `servedQuestionId` is the card's question   |
| The second-try mistake video  | `video-hint` in `apps/api/src/routes/exam.ts`             | Options of try 2's shown question                                    |
| Teacher review queue          | `apps/api/src/routes/answerReviews.ts`, `ReviewQueuePage` | Show the shown question's prompt and marking scheme next to the scan |
| Mastery sheet drawer          | `packages/core/src/reports/service.ts`, `MasterySheet`    | Add each try's question and answer                                   |

These stay on the paper's question: everything that reads `QuestionResult`, time per
question (`secondsBySessionQuestion`, which sums all tries), the teacher overview,
confidence bands, the study plan, notifications and `closeOpenLadders`.

## 6 · Content: making similar questions

Nothing reaches a student unless a person approved it (decision 1).

- **AI drafter** `similarQuestionsFor()` in `packages/core/src/ai` (`work-on-ai`). The
  input is the source question (prompt, options, type, marks, sub-topic), clamped. The
  output is 2–4 drafts, each with a prompt, options, a key and TEAM parts. The system
  prompt is built with `injectionGuard()` and carries `HINT_LADDER_RULES` for its tips;
  its fingerprint is registered in `guardrails.ts`; output tokens are capped; guardrails
  run on input and output. A refusal returns no drafts, never half of one.
- **Answer check.** Each draft is solved again, independently and without its key, by
  the per-question solve the paper pipeline already has. A draft is kept only when the
  two keys agree. An MCQ draft that reuses the source's option set is dropped, and so
  is a near-duplicate of an existing bank question.
- **Review.** Drafts live in editor state, never as `Question` rows a student could
  reach. Approving one creates the rows and links the group in one function
  (`linkSimilarQuestions()`), which calls `assertSimilar()` and stores TEAM the way
  publish does (`explanationToSupport()`).
- **Where.** The platform console's Past papers editor and the curriculum bank (GLOBAL),
  and the teacher's paper editor (TENANT, created on publish). Each paper shows its
  coverage, for example "8 of 10 questions have two similar questions".
- **Seeded bank backfill.** A `similar-questions` worker queue, one job per question
  (`add-background-job`), idempotent: it skips a question whose group already has two
  approved members. Drafts land in a review list; nothing approves itself.
- **Seed JSON** gains an optional group key, so `pnpm db:seed` can carry approved groups
  and converge on re-run like the rest of the seed.

## 7 · Web (`apps/web`)

- **`examStore`** gains `rungs[questionId][n]`, hydrated from `GET /student-papers/:spId`.
- **`AnswerPanel`**'s state machine gains a help step:
  `ANSWERING → GRADING → HELP → (next try | RESULT)`. HELP shows the verdict with that
  try's help. Its button is **Try a similar question** (tries 1–2, wrong), which calls
  the rung route **from the click handler**, never from an effect (rule 11), or **Next
  question** once a bucket is reached. Help never blocks moving on.
- **`QuestionDisplay`** renders the shown question, labelled "Question 2 of 3 · similar
  to the one you just tried".
- **Written answers.** No pre-fill from the previous try, because it is a different
  question. **Submit anyway** is removed; **Mark as unanswered** stays (decision 4).
- **`AttemptBar`** copy follows the new rungs: "Give it your best shot", then "A similar
  question — your tips are above", then "One more — theory and examples are above".
- **`ScaffoldReveal`** shows on Orange as well as Pink. The server's `scaffoldActive`
  stays the only switch.
- **Theory drawer** opens after try 2 is graded, and stays readable for the sitting.
- **Next question** goes to the next unfinished question in the paper. The picker stays.
- **Reports**: the mastery sheet drawer, the teacher's one-student view and the review
  queue show each try's question and answer.
- Design system as usual: bucket names capitalised, Indian English, motion 120–180 ms.

## 8 · Rules and docs to update when it ships

- **AGENTS.md, rule 1.** Help after try _n_ is read from try _n_'s question, which is
  closed by then, and the next try is a different question. Tries 2 and 3 are never in
  the paper payload and are served only when their try opens.
- **AGENTS.md, rule 3.** Add `LadderRung(studentPaperId, questionId, attemptIndex)` to
  the idempotency keys.
- **AGENTS.md.** Add the `servedQuestionId` reading rule from § 5.
- **`docs/PLATFORM_FLOW.md` § 4**: the diagram and the bucket table.
- The header comment in `binAssignment.ts`, and `docs/ARCHITECTURE.md`.

## 9 · Tests

- **`binAssignment`**: help on right answers under `SIMILAR_QUESTIONS`; scaffold on
  Orange there only; `SAME_QUESTION` unchanged except that `workedExamples` is gone.
- **`variants`**: `assertSimilar` rejects each mismatched attribute and every
  cross-tenant pairing; `pickVariant` excludes the paper's questions and those already
  shown, prefers never-met, is reproducible, and returns `null` on an empty pool.
- **Exam route**:
  - try 2 cannot open before try 1 is graded wrong, or while it awaits a teacher;
  - two concurrent opens get one pick;
  - an attempt with a missing or mismatched rung is a 409;
  - grading uses the shown question's key;
  - another tenant's question is never served;
  - a `SAME_QUESTION` sitting behaves exactly as today.
- **Redaction**: the rung payload passes `stripQuestionForExam()`, with no key and no
  `ASSIST_FIELDS`.
- **Access**: practice refuses a group member of an open sitting's question.
- **Common errors**: wrong options are tallied by the shown question.
- **Worker**: grades the shown question; a re-delivered job does not touch the card.
- **AI**: the parity suite picks up the drafter's injection guard; a refusal yields no
  drafts; a key disagreement drops the draft.
- **Live** (`verify-changes`): a local school, one paper with full coverage, and one
  question driven into each of the five buckets.

## 10 · Rollout: one branch and PR per step

| Step | Branch                              | What                                                                                                                                                                             | Behaviour change       |
| ---- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| 1    | `fix/exam-worked-solution-leak`     | Stop sending `workedExamples` with the second try's help, in the exam route, `/support` and the worker, with a test. Independent of the rest; worth doing first                  | Small: closes the leak |
| 2    | `feat/similar-question-schema`      | The expand migration from § 1 with its backfill; `variants.ts`; `visibleTo()` moved to `@cwy/db`; tests                                                                          | None                   |
| 3    | `feat/similar-question-drafting`    | AI drafter, answer check, review UI, coverage badge, backfill queue                                                                                                              | Consoles only          |
| 4    | `feat/similar-question-journey-api` | API, worker and § 5 readers. Every tenant is still `SAME_QUESTION`                                                                                                               | None until switched on |
| 5    | `feat/similar-question-journey-web` | The student and teacher UI                                                                                                                                                       | None until switched on |
| 6    | —                                   | Switch on the first-party workspace in the platform console, then schools one at a time                                                                                          | Yes                    |
| 7    | `chore/similar-question-contract`   | `Attempt.servedQuestionId` NOT NULL. Once every tenant is switched and no `SAME_QUESTION` sitting is open, retire that branch of `assignBin` (the enum value stays, for history) | None                   |

## Risks

- **A wrong key on a generated question.** Mitigated by the second solve and human
  approval. **Change answer key** still works on any question afterwards.
- **Fairness between students.** Two students may meet different Questions 2 and 3.
  Marks and buckets are unaffected, and review should check that difficulty matches.
- **Paper time.** Help after every try costs reading time under an ENFORCED timer,
  which is why help never blocks **Next question**.
- **Item analysis.** Statistics for tries 2 and 3 now span several questions. Per-
  question statistics should group by `servedQuestionId`.
- **Re-sits.** Question 1 repeats by design, because the paper is fixed.
- **The authored scaffold** is per sub-topic, so its worked examples can still match
  another question of the same sub-topic in the same paper. This is the open question
  from the scaffolding PR, and this change does not settle it.
