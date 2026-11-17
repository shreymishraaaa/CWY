# Attempt journey: how it is built

> **Status: built** on `feat/similar-question-journey` (2026-11-17). Read
> [README.md](./README.md) first: it describes what changed for a student and a
> teacher, and the decisions behind it. This page is the map of the code, for
> engineers.

## The idea that keeps it small

`questionId` keeps meaning **the paper's question** everywhere it meant that before:
`Attempt`, `QuestionResult`, `TaskCard`, `QuestionTiming`, the SSE events and every
report. One fact was added: **which question each try showed**. `assignBin`'s buckets
and marks, `finalizeAttempt`, `closeOpenLadders` and every idempotency key from rule 3
work as they did.

Three things changed:

1. **What a try shows.** Try 1 shows the paper's question. On a `SIMILAR_QUESTIONS`
   sitting, tries 2 and 3 show a member of that question's `QuestionVariantGroup`.
2. **When help opens.** After every graded try, right or wrong, read from the question
   that try showed.
3. **The readers that interpret `Attempt.submittedAnswer`.** An option index means
   something only against the question it answered, so they read `servedQuestionId`.

## 1 · Data model

Migrations `20261117062709_similar_question_journey` and
`20261117074950_similar_question_journey_default`, expand-only:

| What                                                   | Why                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enum AttemptJourney`, `StudentPaper.journey`          | Fixed when a sitting starts. Existing rows get `SAME_QUESTION`, and the column's default stays `SAME_QUESTION`: new code sets `SIMILAR_QUESTIONS` itself (`NEW_SITTING_JOURNEY`) when it creates a sitting (exam, practice by topic, diagnostic), so an old instance mid-deploy never starts a journey it cannot serve. |
| `QuestionVariantGroup`                                 | A group of interchangeable questions. Carries only whose it is (`visibility`, `ownerTenantId`, with `variant_group_visibility_owner_chk`); what makes members similar lives on the questions.                                                                                                                           |
| `Question.variantGroupId`                              | Membership.                                                                                                                                                                                                                                                                                                             |
| `LadderRung(studentPaperId, questionId, attemptIndex)` | What a sitting showed at try 2 or 3. First write wins.                                                                                                                                                                                                                                                                  |
| `Attempt.servedQuestionId`                             | What an answer answers. Written once, on create. Backfilled to `questionId`; nullable until the contract migration, so readers filter through `answeredOneOf()`, which reads a null as `questionId`.                                                                                                                    |

The rung and the attempt both carry the served question because they record different
facts: what was offered (which may never be answered) and what an answer answers. The
route copies one into the other, and both are write-once.

## 2 · Core (`packages/core`, `packages/db`)

| Piece                                                    | Where                           | What it does                                                                                                                                                                                                                      |
| -------------------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `supportAfterAttempt`, `opensScaffold`, `revealedFields` | `binAssignment.ts`              | The help each try opens, by journey; scaffold on Pink, and after any third try on the new journey; the worked solution (`SOLUTION_FIELDS`) only when the question just answered will not be asked again. Buckets untouched.       |
| `pickSimilarQuestion`, `openRung`, `servedQuestionIdFor` | `ladderRungs.ts`                | Choose and record a try's question: a group member visible to the workspace, of an enabled type, not on this paper, not shown this sitting, never-met first, ties broken by a hash of the rung. None left → the paper's question. |
| `finalizeAttempt`                                        | `finalizeAttempt.ts`            | Writes `servedQuestionId`; a wrong try opens the next rung **inside the same transaction**, so the help can tell whether the next try repeats the question. `questionAskedAgain()` reads that.                                    |
| `supportPayloadFor`                                      | `support.ts`                    | The one builder of a try's help, used by the exam route, the AI grader and the reload resolver.                                                                                                                                   |
| `similarityMismatch`, `linkSimilarQuestions`             | `packages/db/src/variants.ts`   | The one definition of "similar enough", and the one writer of a group.                                                                                                                                                            |
| `visibleTo`                                              | `packages/db/src/visibility.ts` | Moved down from the API so the picker and the content routes share it.                                                                                                                                                            |

The exam also opens a missing try on demand — in the attempt route and in
`GET …/rungs` — for a ladder whose latest try is a plain wrong answer: a grader that
predates rungs (an old instance mid-deploy) opens none, and without this the
student would wait for a question that never comes.

Opening the next try at grading time replaced the planned "open a rung" POST route.
It is simpler (no client write, nothing to call from an effect) and it is what lets the
help after try 2 include the worked solution safely.

## 3 · Similar questions: drafting

- **Prompt.** `similarQuestionsSystemPrompt()` in `ai/prompts.ts` is a fixed base
  (output rules, `HINT_LADDER_RULES`, the injection guard on `<source_questions>`) with
  the subject-and-class guidance in its middle. The guidance comes from
  [`ai/subject-prompts/`](../../packages/core/src/ai/subject-prompts/README.md): one
  file per subject slug per class, and `generic.ts` for anything without one.
- **Drafting.** `draftSimilarQuestions()` in `ai/similarQuestions.ts`: six rows a call,
  three calls at a time, inside `SIMILAR_BUDGET_MS` (five minutes). Layer 1 screens each
  row; each draft must pass `similarQuestionProblem` and Layer 2.
- **Notation.** A draft is written in its source's notation. The prompt says so,
  and `toSourceNotation()` (`ai/plainMath.ts`) makes sure: a number wrapped in `$`
  signs is always just the number, and on a paper with no `$…$` maths the rest
  becomes plain text (x², √2, 3/4), kept as LaTeX only where plain text cannot say
  it.
- **Explanations.** `EXPLANATION_RULES` in `ai/prompts.ts` is the one definition for
  the paper solve, similar questions and TEAM drafting: the idea and its main
  formula, law or rule first (no values from the question, never its answer — that
  line is stored as `theoryRef`), then three to six worked steps with the
  question's values put in, up to 150 words, the correct choice named by its value.
- **Answer check.** Each MCQ draft is solved again by `similarCheckSystemPrompt()` on
  `<check_questions>`, without its key; a disagreement drops it. If the check cannot
  run, the drafts are kept for the teacher's review and the miss is logged.
- **Where it runs.** `customPaperExtract` drafts after solving and tagging, before the
  paper reaches `review`, because the editor saves rows whole and a late draft would
  overwrite the teacher's edits. A copied re-upload with no similar questions gets
  them too. `POST /teacher/custom-papers/:id/similar` and
  `POST /platform/papers/drafts/:id/similar` redraft one row on demand.
- **Publish.** `publishRowWithSimilar()` creates the row's question and each similar
  one through the same create-data builder, then calls `linkSimilarQuestions`.
  `publishableItems` refuses a broken similar question with a sentence naming it. A row
  with none still publishes.

## 4 · API and worker

| Route or job                                        | Change                                                                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /student-papers/:spId/attempts`               | Resolves the try's question (`servedQuestionIdFor`; 409 if not opened), grades against it, writes `servedQuestionId`, returns `support` on every graded try. |
| `GET /student-papers/:spId/rungs/:questionId` (new) | The opened tries' questions, through `stripQuestionForExam()`.                                                                                               |
| `GET …/support/:questionId`                         | The latest graded try's help, from the question it showed; on the new journey also after the question closes.                                                |
| `GET …/theory`, `…/theory-hint`, `…/video-hint`     | Open once try 2 is graded (the old journey: graded wrong); read try 2's question. The video searches the mistake only after a wrong try.                     |
| `GET …/scaffold`, `…/scaffold-steps`                | Same gate (`scaffoldActive`); about the last question shown.                                                                                                 |
| `processAiGrade`                                    | Marks against `attempt.servedQuestionId`; bucket marks and clock from the paper's question.                                                                  |
| `access.ts` withholding                             | A question counts as on a paper when any member of its group is, so practice cannot mark a try's similar question before it is reached.                      |
| Review queue, card "your answer", common errors     | Read the question answered (`servedQuestionId`).                                                                                                             |

## 5 · Web

- `examStore` carries the sitting's `journey`.
- `AnswerPanel`: after a wrong try, a help step (`TryHelp`) and **Try a similar
  question**; the try's question from the rungs route; help beside the bucket on a right
  answer; `ScaffoldReveal` after a right third try too (`solved`). A typed answer is
  carried over only when the same question is asked again.
- Paper editor: `SimilarQuestionsEditor` under each row, editable, with the publish rule
  shown inline and **Draft with AI**.

## 6 · Verified

- `pnpm typecheck`, `pnpm test` (738 tests across eight packages, 444 of them in core) and
  `pnpm lint` clean.
- Live, on the local stack: a four-question PDF uploaded as a teacher got two similar
  questions per row in ~25 s, all keys correct; a save round-trip kept them; a redraft
  replaced one row's; a broken one refused publish; publish wrote 12 questions in 4
  school-owned groups. A student then took the paper through Orange (three different
  questions, scaffold opened), Green (tips shown), Blue (theory shown) and a typed
  answer graded by the AI worker against the similar question it answered. No paper or
  rung payload carried a key; a similar question of an open sitting was withheld;
  results, cards and the report were per paper question. A sitting started before the
  migration kept the old flow.

## 7 · Deploying

- Run both migrations (`pnpm db:deploy`); they only add, plus a one-time backfill of
  `Attempt.servedQuestionId`.
- **Deploy the worker before the API.** A new worker grades old sittings correctly,
  but an old worker would grade a typed answer on a new sitting against the paper's
  question instead of the similar one the student saw.

## 8 · Still to do

- **Contract migration:** backfill `Attempt.servedQuestionId` again (attempts old
  instances wrote mid-deploy), then make it NOT NULL and drop `answeredOneOf`. Later, when no `SAME_QUESTION` sitting is open, retire that branch of the
  ladder (keep the enum value for history).
- **Seeded CWY papers** have no similar questions. Drafting them is a batch job over the
  bank with an operator's review; until then their tries ask the same question again.
- **Mastery sheet drawer:** show each try's question and answer, not only the paper's
  question.
- **Practice pools:** similar questions are ordinary bank questions, so practice by
  topic, drills and the bank picker can serve them. Decide whether to keep that or
  leave out `similar_question`-tagged rows.
- The authored scaffold is per sub-topic, so its worked examples can still match
  another question of the same sub-topic in the same paper — the open question from the
  scaffolding PR, which this change does not settle.
