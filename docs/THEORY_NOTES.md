# Theory notes

A theory note is the reading a student opens from **Read Theory** during a test.
It unlocks with the rest of the re-teach material: after the student's second
wrong attempt on a question, before their third.

There is one note per **topic** or **sub-topic**. A sub-topic's own note is shown
when it has one; otherwise the student sees the note for its topic. If neither
exists, the student sees the question's one-line theory reference instead.

## Uploading

1. Sign in at `/staff` as a platform operator and open **Curriculum**.
2. Choose the board, grade, subject and unit, then click a **topic**, or a
   **sub-topic** under it.
3. In the **Theory note** panel below the columns, choose **Upload JSON** (or
   **Replace JSON**).

The file is checked before anything is saved. If it is rejected, the panel lists
each field that is wrong, named the way it appears in your file — for example
`sections[2].body: Too small` — so you can fix it and upload again. **Preview**
shows the note exactly as a student will see it. **Template** downloads a
complete, valid example to start from.

Notes are filed by the node's concept key, not its id, so a note written this
year stays attached when the curriculum is copied into next academic year.
Renaming a topic or sub-topic does not detach its note.

## The format

A UTF-8 JSON file, at most 64 KB. Unknown keys are rejected, so a misspelt field
name fails the upload instead of quietly disappearing.

```json
{
  "format": "cwy.theory/1",
  "title": "Nature of roots of a quadratic equation",
  "summary": "The discriminant tells you how many real roots $ax^2 + bx + c = 0$ has.",
  "sections": [
    {
      "heading": "The discriminant",
      "body": "For $ax^2 + bx + c = 0$, the discriminant is $D = b^2 - 4ac$.",
      "points": ["$D > 0$: two distinct real roots.", "$D < 0$: no real roots."]
    }
  ],
  "keyPoints": ["Write the equation in standard form first."],
  "formulas": [{ "label": "Discriminant", "expression": "D = b^2 - 4ac", "note": "optional" }],
  "examples": [
    {
      "question": "Find the nature of the roots of $2x^2 - 4x + 3 = 0$.",
      "steps": ["$a = 2$, $b = -4$, $c = 3$.", "$D = 16 - 24 = -8$."],
      "answer": "No real roots."
    }
  ],
  "commonMistakes": ["Dropping the sign of $b$ when squaring."],
  "remember": "Read $D$ first."
}
```

| Field            | Required | Limits                                                                     | Shown as                          |
| ---------------- | -------- | -------------------------------------------------------------------------- | --------------------------------- |
| `format`         | yes      | exactly `"cwy.theory/1"`                                                   | —                                 |
| `title`          | yes      | up to 200 characters                                                       | the note's heading                |
| `summary`        | no       | up to 1,500                                                                | a short paragraph under the title |
| `sections`       | yes      | 1–20, each `heading` + `body`, optional `points` (up to 20)                | the explanation, in order         |
| `keyPoints`      | no       | up to 15 lines                                                             | bullet list                       |
| `formulas`       | no       | up to 20, each `label` + `expression` (LaTeX without `$`), optional `note` | formula cards                     |
| `examples`       | no       | up to 10, each `question` + `steps` (1–15), optional `answer`              | worked examples                   |
| `commonMistakes` | no       | up to 15 lines                                                             | bullet list                       |
| `remember`       | no       | up to 500                                                                  | a highlighted closing line        |

**Maths:** write inline maths between `$…$` and display maths between `$$…$$`;
it is rendered with KaTeX. In JSON a backslash must be doubled, so `\frac` is
written `\\frac`.

**No HTML.** Text is shown as text. Tags, links and scripts are not interpreted,
so they appear literally rather than running on a student's screen.

The schema is `theoryNoteSchema` in `packages/config/src/contracts/theory.ts`,
and the template is `THEORY_NOTE_TEMPLATE` beside it. Both the upload check and
the student's screen read that one definition.
