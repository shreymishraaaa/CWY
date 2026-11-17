# Subject prompts

One file per subject per class, read into the system prompt that drafts
**similar questions** while a paper upload is being read. A student meets those
questions at tries 2 and 3 of a question instead of the same question again (see
[`docs/attempt-journey`](../../../../../docs/attempt-journey/README.md)).

```text
subject-prompts/
├── index.ts               the registry, and subjectGuidanceFor()
├── types.ts               SubjectPrompt
├── generic.ts             for any subject or class without a file
└── <subject-slug>/
    └── grade-<class>.ts   e.g. mathematics/grade-10.ts
```

## How a file is used

`similarQuestionsSystemPrompt()` in [`../prompts.ts`](../prompts.ts) builds the
system prompt from a fixed base (the output rules, the hint rules and the injection
guard) and puts the subject's guidance in the middle. The base decides _what_ is
written for every similar question; a subject file decides _how to vary a question
well in that subject at that class_: what to change, what to hold still, and how to
check the answer.

`subjectGuidanceFor(subject.slug, grade)` picks the file by the subject's slug and
the class `gradeLabel()` prints for the grade code (`TEN` → `10`). A subject or class
with no file gets [`generic.ts`](./generic.ts). That is deliberate: boards, grades
and subjects are rows an operator adds, so a missing file must never be an error.

## Adding or changing one

1. Create `<subject-slug>/grade-<class>.ts` exporting a `SubjectPrompt`. The slug
   must match `Subject.slug` exactly (`computer-science`, not `Computer Science`).
2. Add it to `SUBJECT_PROMPTS` in [`index.ts`](./index.ts).
3. Run `pnpm --filter @cwy/core test`. `subjectPrompts.test.ts` checks every file is
   registered once, uses the bullet format, and stays within the length limit.

Write the guidance as bullet lines starting `- `, board-neutral (the base prompt
names the board), in the sentence case and Indian-English vocabulary of the rest of
the product. Keep it about the subject: the output format, the hint rules and the
injection guard belong to the base prompt, and repeating them here would let the two
copies drift.

Unlike the base prompts in `prompts.ts`, these files are not fingerprinted by the
guardrails, so editing their wording is safe. The base prompt they sit inside still
carries the fingerprinted injection guard.
