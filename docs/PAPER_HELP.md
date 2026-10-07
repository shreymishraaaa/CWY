# Past papers and their help files

CWY's own board papers live in the platform console under **Past papers**
(`/admin/papers`). A paper published there is GLOBAL: it reaches every student
on its board and grade under **Tests & papers → Past papers**, and **Beat your
best** once they have sat it.

## Adding a paper

Sign in at `/staff` as a platform operator, open **Past papers** and choose
**Add paper**. Pick the board and grade, the subject and the exam year, then:

- **Upload a PDF** — AI reads the paper, solves each question, and files each
  one under one of the subject's real sub-topics (one model call for the whole
  paper; a question it is not sure about is left untagged for you). The draft
  shows "Reading PDF…" until it is done.
- **Type it in** — an empty draft you fill question by question.

Either way the paper is a **draft** until you publish it. Every field of every
row is editable: the question, its options and correct choice, marks, time, the
TEAM (hints, explanation, answer and marking scheme, common mistakes), the video
and the sub-topic. **↻ Re-tag with AI** re-reads one question; **Generate TEAM
with AI** drafts its support. Both stay editable.

Publishing is refused until every question is multiple choice, has at least two
options and a marked choice, and is filed under a sub-topic of the subject — a
paper for every school cannot leave a question nobody's report can place.

If AI is unavailable (no key, or the daily limit), an uploaded PDF fails with a
message saying so. The draft is kept: add the questions by hand and save, and it
becomes a typed-in paper.

**Withdraw** takes a published paper off every student's list and stops new
sittings. Sittings already made, and their reports, keep working. **Restore**
puts it back. Only a draft that was never published can be deleted.

## Editing a published paper

Open any live paper — seeded with the curriculum or published here. Each
question's hints, explanation, common mistakes, video and sub-topic can be
changed and saved one question at a time. These are written to the question
itself, so every paper that carries it shows the change.

The question, its options, its correct choice and its answer are held still.
**Change answer key** unlocks them for one question after a confirmation:
results students already have are **not** re-marked. Marks, time and type are
fixed once published.

## The help file

**Download help JSON** saves the whole paper's help as one file; **Upload help
JSON** applies an edited copy. The file is checked before anything is saved, and
a rejected file lists each wrong field the way it appears in your file — for
example `questions.qy_cbse_ten_mathematics_2024_1: Unrecognized key: "tipText"`.
A file is applied whole or not at all.

```json
{
  "format": "cwy.paperhelp/1",
  "paperId": "pyq_cbse_ten_mathematics_2024",
  "title": "CBSE Class 10 Mathematics — 2024",
  "questions": {
    "qy_cbse_ten_mathematics_2024_0": {
      "number": 1,
      "prompt": "Three bells ring at intervals of $9$, $12$ and $15$ minutes…",
      "tipsText": "Events recurring together happen at the LCM of their intervals.",
      "strongHintText": "Find LCM(9, 12, 15) and add it to 8:00 a.m.",
      "theoryRef": "LCM applications",
      "videoRef": "https://www.youtube.com/watch?v=XXXXXXXXXXX",
      "workedExamples": [{ "step": "Step 1", "explanation": "LCM(9, 12, 15) = 180 min." }],
      "commonErrors": [{ "description": "Using HCF instead of LCM", "weight": 1 }]
    }
  }
}
```

| Key | What it is |
| --- | --- |
| `format` | Always `cwy.paperhelp/1`. |
| `paperId` | The paper the file belongs to. A file for another paper is refused. |
| `title` | For your reference. Ignored on upload. |
| `questions` | One entry per question, keyed by the question's id — as downloaded. Every id must be on this paper. Questions you leave out are not touched. |
| `number`, `prompt` | For your reference, so you can see which question you are editing. Ignored on upload. |
| `tipsText` | The light hint, shown after a wrong first attempt. At most 500 characters. |
| `strongHintText` | The strong hint, after a second. At most 800 characters. |
| `theoryRef` | One line naming the idea. Students see it under **Read Theory** when no theory note exists for the sub-topic (see `THEORY_NOTES.md`). |
| `videoRef` | The third-attempt video, an `https://` link. A YouTube watch or share link plays inside the exam; any other link opens in a new tab. |
| `workedExamples` | The worked solution, in order: `{ "step": "a short label", "explanation": "one sentence" }`. |
| `commonErrors` | What students get wrong here. A plain string, or `{ "description", "weight" }` to keep a grading weight. |

A key that is present **replaces** that field; an empty string (or `[]`)
clears it. A key that is absent leaves the field as it is. Text accepts maths
between `$…$`. The file has no field for the question, its options or its
answer — the answer key cannot be changed through it.

Uploading a file you just downloaded, unchanged, changes nothing.
