# Attempt journey: three similar questions instead of one question three times

> **Status: proposed, not built** (2026-11-17). No code has changed. This page
> compares today's attempt flow with the one in the product flowchart _"Complete
> flowchart (five final buckets)"_. How we would build it, and in what order, is in
> [IMPLEMENTATION.md](./IMPLEMENTATION.md).

## The change in one paragraph

Today a student gets up to three tries at the **same** question, and help opens only
after a **wrong** try: a hint after the first, video and theory after the second, and
scaffolding when the question closes in Pink. In the new journey each try is a
**different question**. Question 1 is the paper's question. Questions 2 and 3 are
similar to it — same topic, sub-topic, descriptor, difficulty and marks — but not the
same, so a student cannot carry an answer over from memory. Help is shown after
**every** try, right or wrong: tips after Question 1; theory, examples and explanation
after Question 2; scaffolding after Question 3. The five buckets, their marks and the
two clocks do not change.

## The two flows

### Today: one question, up to three tries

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

### After: three similar questions, help after every try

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

| Moment                               | Today                                                                       | After                                                                                          |
| ------------------------------------ | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Try 1                                | The paper's question                                                        | Unchanged                                                                                      |
| Try 1 right                          | Green or Purple, then the next question                                     | Green or Purple, **plus Question 1's tips**, then the next question                            |
| Try 1 wrong                          | A hint for the same question                                                | Question 1's tips, then **Question 2**                                                         |
| Try 2                                | The same question again, with the hint on screen                            | **A different, similar question.** The tips stay on screen                                     |
| Try 2 right                          | Blue                                                                        | Blue, **plus Question 2's theory, examples and explanation**                                   |
| Try 2 wrong                          | Video and theory open for the same question                                 | Question 2's theory, examples and explanation (and its video), then **Question 3**             |
| Try 3                                | The same question a third time                                              | **Another different, similar question**                                                        |
| Try 3 right                          | Orange                                                                      | Orange, **plus scaffolding**                                                                   |
| Try 3 wrong                          | Pink, plus scaffolding                                                      | Unchanged                                                                                      |
| **Mark as unanswered**               | Closes the question in Pink at once, and scaffolding opens                  | Unchanged (decision 4)                                                                         |
| Written answer, second or third try  | The last typed answer is filled in again, and **Submit anyway** can keep it | An empty box, because it is a different question. **Submit anyway** is dropped (decision 4)    |
| Paper submitted with a question open | That question closes in Pink                                                | Unchanged                                                                                      |
| Re-sitting a CWY paper               | The same three tries at the same questions                                  | Question 1 repeats (the paper is fixed); Questions 2 and 3 prefer ones the student has not met |

## What does not change

- **The five buckets and their marks.** Green and Purple earn 100% of the question's
  marks, Blue 50%, Orange 25%, Pink 0%. All three questions carry the same marks, so a
  four-mark question still earns 4 / 4 / 2 / 1 / 0.
- **The two clocks.** The paper's clock, and Question 1's Green/Purple clock. Questions
  2 and 3 are not timed for a bucket, exactly as tries 2 and 3 are not today.
- **The paper is the plan.** Question 1 of every slot is what the teacher or CWY put in
  the paper, in its order. "Next question" means the next question in the paper.
  Choosing the next paper question adaptively is a separate change and not part of
  this one.
- **Everything is still counted per paper question.** Results, marks, averages, the
  teacher overview, the mastery sheet and task cards: a ten-question paper is still
  out of ten questions, whichever Question 2 or 3 a student met on the way.
- **Grading.** MCQs are marked instantly, written answers by the AI grader, and a scan
  the model cannot read confidently still goes to the teacher with no bucket. The
  grader simply marks Question 2 or 3 against its own answer key.
- **No answer key reaches the browser before that question has been answered.**

## "Similar but not the same"

Questions 2 and 3 must **match** Question 1 on:

- **sub-topic**, and so topic;
- **question type**, which is what the descriptor is today (`QUESTION_DESCRIPTOR`: an
  MCQ is "Recall and identify the correct statement", a short answer "Define the term
  and give one example", and so on);
- **difficulty**;
- **marks and time**.

They must **differ** in wording, numbers or context. For an MCQ, the options differ in
value and order, so "it was option B" is no help.

A Question 2 or 3 is **never** another question in the same paper, and never one the
student has already met in this sitting. Where the bank allows, it is one they have
never met at all. The server chooses it when that try opens and keeps it for the rest
of the sitting, so a reload does not change it, and the student cannot choose or
preview it.

### The content gap

This is mostly a content change. In the local development database (the seed plus local
test content, not production) there are 869 questions placed in papers. For each, we
counted the other bank questions with the same sub-topic, type, difficulty and marks:

| Other questions that match | Paper questions |
| -------------------------- | --------------- |
| None                       | 305             |
| One                        | 201             |
| Two or more                | 363             |

A matching sub-topic and difficulty does not make a good Question 2 either: two
questions can share both and test quite different skills. So the plan drafts similar
questions with AI, checks each answer key by solving it a second time, and has a person
approve them before any student sees one. See
[IMPLEMENTATION.md § 6](./IMPLEMENTATION.md#6--content-making-similar-questions).

## Decisions to confirm before building

| #   | Question                                                          | Recommendation                                                                                                                                                                                                                                              |
| --- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Where do Questions 2 and 3 come from?                             | Explicit groups of similar questions, drafted by AI, answer-checked by a second AI solve, approved by a person. The alternative, picking any bank question with the same sub-topic, type, difficulty and marks, is faster, but "similar" is not guaranteed. |
| 2   | What if a question has no similar question left to give?          | Fall back to today's behaviour for that question (the same question again) while content is being built, and show each paper's coverage in the console. Later, refuse to publish a paper without it.                                                        |
| 3   | Is help shown after a **right** answer?                           | Yes, as the flowchart says, but it never blocks **Next question**: a Green student can read the tips or move on.                                                                                                                                            |
| 4   | What does **Mark as unanswered** do?                              | Keep it as it is: close the question in Pink at once and open scaffolding. Drop **Submit anyway**, which keeps a typed answer to the previous question. The alternative is to treat it as a wrong try and move to the next similar question.                |
| 5   | Where does the video go? The flowchart does not place it.         | With the second try's help (theory, examples and explanation), where it is today.                                                                                                                                                                           |
| 6   | Scaffolding after an Orange, and after a Pink reached by skipping | Both: Orange because the flowchart says scaffolding follows Question 3 whatever the answer; a skipped Pink because that student needs it most.                                                                                                              |
| 7   | Which question does the task card hold?                           | Question 1, the paper's question, as today. Reviewing a card could later serve a similar question too.                                                                                                                                                      |
| 8   | Does a closed question show its correct answer during the paper?  | No. The report shows it after submission, as today.                                                                                                                                                                                                         |
| 9   | Which sittings get the new journey?                               | Decided once, when the sitting starts. A paper in progress at the switch-over finishes on today's flow. Switched on per workspace by CWY, first-party first.                                                                                                |
| 10  | Is "descriptor" more than the question type?                      | Today it is the type. A richer learning-outcome descriptor per question would be a separate change. A similar-question group already guarantees that its members match.                                                                                     |

## A problem in today's flow that this also fixes

Today, when a student's second try is wrong, the response that opens video and theory
also carries that question's `workedExamples`, which is its own stored worked solution,
**before the third try**. The exam screen does not display them, but they are in the
network response, readable in the browser's developer tools.

We checked this on the local stack on 2026-11-17. Answering `q_trig_sin30` wrong twice
returned `tipsText, videoRef, theoryRef, workedExamples`. Of the 1,036 bank questions
with worked steps, 1,028 have steps written for that question, for example "EC = 4.5 ×
5/3 = 7.5 cm". The other 8 have a generic placeholder.

In the new journey, the worked solution shown after try 2 belongs to Question 2, which
is already closed, and Question 3 is a different question. Independently of this
redesign, a small fix closes it today: stop sending `workedExamples` in the second
try's help.
