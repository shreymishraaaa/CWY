# Attempt journey: three similar questions instead of one question three times

> **Status: built** on `feat/similar-question-journey` (2026-11-17), with the fix in
> `fix/exam-worked-solution-leak` merged into it. This page compares the attempt flow
> before and after the change, following the product flowchart _"Complete flowchart
> (five final buckets)"_, and records the decisions taken. How it is built is in
> [IMPLEMENTATION.md](./IMPLEMENTATION.md).

## The change in one paragraph

Until now a student got up to three tries at the **same** question, and help opened
only after a **wrong** try: a hint after the first, video and theory after the second,
and scaffolding when the question closed in Pink. Now each try is a **different
question**. Question 1 is the paper's question. Questions 2 and 3 are similar to it —
same topic, sub-topic, descriptor, difficulty and marks — but not the same, so a
student cannot carry an answer over from memory. They are written by AI while the
teacher's PDF is read, using a system prompt for the paper's subject and class, and
the teacher reviews them with the rest of the paper. Help is shown after **every**
try, right or wrong: tips after Question 1; theory, examples and explanation after
Question 2; scaffolding after Question 3. The five buckets, their marks and the two
clocks do not change.

## The two flows

### Before: one question, up to three tries

```mermaid
flowchart TB
    Q1["Try 1<br/>the paper's question"] --> A1{"Correct?"}
    A1 -->|"Yes, within time"| G["Green · 100%"]
    A1 -->|"Yes, over time"| P["Purple · 100%"]
    A1 -->|No| H1["A hint opens"]
    H1 --> R2["Try 2<br/>the SAME question again"]
    R2 --> A2{"Correct?"}
    A2 -->|Yes| B["Blue · 50%"]
    A2 -->|No| H2["Video and theory open"]
    H2 --> R3["Try 3<br/>the SAME question again"]
    R3 --> A3{"Correct?"}
    A3 -->|Yes| O["Orange · 25%"]
    A3 -->|No| K["Pink · 0%"]
    K --> S["Scaffolding opens"]

    classDef green fill:#EAF3DE,color:#27500A,stroke:#639922;
    classDef purple fill:#EEEDFE,color:#3C3489,stroke:#534AB7;
    classDef blue fill:#E6F1FB,color:#0C447C,stroke:#185FA5;
    classDef orange fill:#FAEEDA,color:#633806,stroke:#BA7517;
    classDef pink fill:#FBEAF0,color:#72243E,stroke:#D4537E;
    class G green;
    class P purple;
    class B blue;
    class O orange;
    class K pink;
```

### Now: three similar questions, help after every try

```mermaid
flowchart TB
    Q1["Question 1<br/>the paper's question"] --> T1["Tips for Question 1<br/>shown whatever the answer"]
    T1 --> A1{"Question 1 correct?"}
    A1 -->|"Yes, within time"| G["Green · 100%"]
    A1 -->|"Yes, over time"| P["Purple · 100%"]
    A1 -->|No| Q2["Question 2<br/>similar to 1, not the same"]
    Q2 --> T2["Theory, examples and explanation<br/>shown whatever the answer"]
    T2 --> A2{"Question 2 correct?"}
    A2 -->|Yes| B["Blue · 50%"]
    A2 -->|No| Q3["Question 3<br/>similar to 1 and 2, not the same"]
    Q3 --> T3["Scaffolding<br/>shown whatever the answer"]
    T3 --> A3{"Question 3 correct?"}
    A3 -->|Yes| O["Orange · 25%"]
    A3 -->|No| K["Pink · 0%"]
    G & P & B & O & K --> N["Next question in the paper"]

    classDef green fill:#EAF3DE,color:#27500A,stroke:#639922;
    classDef purple fill:#EEEDFE,color:#3C3489,stroke:#534AB7;
    classDef blue fill:#E6F1FB,color:#0C447C,stroke:#185FA5;
    classDef orange fill:#FAEEDA,color:#633806,stroke:#BA7517;
    classDef pink fill:#FBEAF0,color:#72243E,stroke:#D4537E;
    class G green;
    class P purple;
    class B blue;
    class O orange;
    class K pink;
```

## What changes, moment by moment

| Moment                               | Before                                                                      | Now                                                                                                       |
| ------------------------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Uploading a paper                    | AI reads the PDF, solves each question and writes its help                  | The same, and AI also writes **two similar questions** per question, with their own tips and explanation  |
| Try 1                                | The paper's question                                                        | Unchanged                                                                                                 |
| Try 1 right                          | Green or Purple, then the next question                                     | Green or Purple, **plus Question 1's tips**, then the next question                                       |
| Try 1 wrong                          | A hint for the same question                                                | Question 1's tips, then **Try a similar question**                                                        |
| Try 2                                | The same question again, with the hint on screen                            | **A different, similar question.** The tips stay on screen                                                |
| Try 2 right                          | Blue                                                                        | Blue, **plus Question 2's theory, examples and explanation**                                              |
| Try 2 wrong                          | Video and theory open for the same question                                 | Question 2's theory, examples and explanation (and its video), then **Question 3**                        |
| Try 3                                | The same question a third time                                              | **Another different, similar question**                                                                   |
| Try 3 right                          | Orange                                                                      | Orange, **plus scaffolding**                                                                              |
| Try 3 wrong                          | Pink, plus scaffolding                                                      | Unchanged                                                                                                 |
| **Mark as unanswered**               | Closes the question in Pink at once, and scaffolding opens                  | Unchanged                                                                                                 |
| Written answer, second or third try  | The last typed answer is filled in again, and **Submit anyway** can keep it | An empty box, because it is a different question. **Submit anyway** keeps what is typed for this question |
| Paper submitted with a question open | That question closes in Pink                                                | Unchanged                                                                                                 |
| Re-sitting a CWY paper               | The same three tries at the same questions                                  | Question 1 repeats (the paper is fixed); Questions 2 and 3 prefer ones the student has not met            |

## What does not change

- **The five buckets and their marks.** Green and Purple earn 100% of the question's
  marks, Blue 50%, Orange 25%, Pink 0%. All three questions carry the same marks, so a
  four-mark question still earns 4 / 4 / 2 / 1 / 0.
- **The two clocks.** The paper's clock, and Question 1's Green/Purple clock. Questions
  2 and 3 are not timed for a bucket, exactly as tries 2 and 3 were not.
- **The paper is the plan.** Question 1 of every slot is what the teacher or CWY put in
  the paper, in its order. "Next question" means the next question in the paper.
- **Everything is still counted per paper question.** Results, marks, averages, the
  teacher overview, the mastery sheet and task cards: a ten-question paper is still
  out of ten questions, whichever Question 2 or 3 a student met on the way.
- **Grading.** MCQs are marked instantly, written answers by the AI grader, and a scan
  the model cannot read confidently still goes to the teacher with no bucket. The
  grader marks Question 2 or 3 against its own answer key.
- **No answer key reaches the browser before that question has been answered.**

## "Similar but not the same"

Questions 2 and 3 **match** Question 1 on:

- **sub-topic**, and so topic;
- **question type**, which is what the descriptor is today (`QUESTION_DESCRIPTOR`: an
  MCQ is "Recall and identify the correct statement", a short answer "Define the term
  and give one example", and so on);
- **difficulty**;
- **marks and time**.

They **differ** in wording, numbers or context. For an MCQ, the options differ in value
and order, so "it was option B" is no help. Publish refuses one that repeats the
original's wording or option set.

A Question 2 or 3 is **never** another question in the same paper, and never one the
student has already met in this sitting. Where there is a choice, it is one they have
never met at all. The server chooses it when the try before is graded wrong and keeps
it for the rest of the sitting, so a reload does not change it, and the student cannot
choose or preview it.

### Where similar questions come from

- **A teacher's upload, and a CWY past-paper upload.** While the worker reads the PDF it
  drafts two similar questions per question, with the system prompt for the paper's
  subject and class from
  [`packages/core/src/ai/subject-prompts`](../../packages/core/src/ai/subject-prompts/README.md).
  An MCQ draft is solved a second time without its key and dropped if the two answers
  disagree. The teacher reviews every one in the paper editor, can edit or remove it,
  and can redraft a row with **Draft with AI**.
- **A typed-in paper.** Rows have no similar questions until the teacher presses
  **Draft with AI** on them.
- **CWY's seeded papers.** None yet. Their tries 2 and 3 ask the paper's own question
  again (see decision 2).

On the first live upload (a four-question Class 10 maths paper) every question got two
similar questions in about 25 seconds, and all eight answer keys were right.

## Decisions taken

| #   | Question                                                          | Decision                                                                                                                                                                                                                                                                                                                                                             |
| --- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Where do Questions 2 and 3 come from?                             | Generated by AI while the uploaded paper is parsed, with its hints, theory and explanation, using a separate system prompt per subject per class (`subject-prompts/`). The teacher reviews them before publishing.                                                                                                                                                   |
| 2   | What if a question has no similar question to give?               | The try asks the paper's own question again, as before, and the help after the previous try leaves out that question's worked solution. This only happens where no similar question exists: CWY's seeded papers, a row typed in by hand and never drafted, or a row whose drafts all failed their checks. A teacher's uploaded paper normally has two for every row. |
| 3   | Is help shown after a **right** answer?                           | Yes, beside the bucket. It never blocks **Next question**.                                                                                                                                                                                                                                                                                                           |
| 4   | What does **Mark as unanswered** do?                              | Exactly what it did: closes the question in Pink at once and opens scaffolding. **Submit anyway** stays too.                                                                                                                                                                                                                                                         |
| 5   | Where does the video go?                                          | With the second try's help (theory, examples and explanation), where it was.                                                                                                                                                                                                                                                                                         |
| 6   | Scaffolding after an Orange, and after a Pink reached by skipping | Both.                                                                                                                                                                                                                                                                                                                                                                |
| 7   | Which question does the task card hold?                           | Question 1, the paper's question.                                                                                                                                                                                                                                                                                                                                    |
| 8   | Does a closed question show its correct answer during the paper?  | No. The report shows it after submission.                                                                                                                                                                                                                                                                                                                            |
| 9   | Which sittings get the new journey?                               | Every sitting the new code starts. A sitting already in progress keeps the old flow to the end. There is no per-school switch.                                                                                                                                                                                                                                       |
| 10  | Is "descriptor" more than the question type?                      | Not in this change. A similar-question group guarantees that its members match.                                                                                                                                                                                                                                                                                      |

## A leak this work also closed

Before, when a student's second try was wrong, the response that opened video and
theory also carried that question's own worked solution, **before the third try at the
same question**. The exam screen did not show it, but it was readable in the browser's
developer tools. It travelled in two fields:

- `workedExamples`, for 1,028 of the 1,036 bank questions with worked steps (checked on
  the local stack, answering `q_trig_sin30` wrong twice);
- `theoryRef`, for uploaded papers: the model often writes an explanation on one line
  ("Concept: … 1. Factorise … 4. Option A is correct."), and the whole line was stored
  as the theory reference.

`fix/exam-worked-solution-leak` closes both: the second try's help no longer carries
`workedExamples`, and an upload's one-line explanation is split into its idea and its
steps. In the new journey the worked solution does go with the second try's help, but
only when the third try shows a different question.
