# Task extraction — developer/client call, 2026-09-22

Capture of a developer↔client requirements call, reorganised into a checklist
and scoped to `apps/prototype` — a no-backend, mock-data UI.

Every line below was checked against the code on 2026-09-22, then **checked
again on 2026-09-23 by using the prototype** — signing in as each persona and
clicking through the screens, rather than re-reading the source. Where the two
disagreed, the screen won and the line was rewritten. Items marked done carry
the date they were built. Priority tags (`P0`–`P3`) and `★` markers are the
client's own.

**All work lands in `apps/prototype`.** `apps/web` is not edited — where a
shared component needed changing, a prototype-local one was written instead
(`HomeworkPanel`, `PeerPairs`, `StudentProgress`, `PaperEditor`,
`PTMReportPage`, …), or the product page was **wrapped** by importing it by
file path (`TodayPage`, `TeacherPapersPage`), which the `@/…` alias does not
match.

## Built so far

72 done · 1 partly done · 48 still open. (The header said 46 · 19 · 52 until
2026-09-24; the file itself counted 49 · 16 · 52 — three items had been closed
without it moving.) What was actually built in this pass, newest first —
everything else marked `[x]` below was already there when the list was written.

**2026-09-24 (evening) · decided with the user, not yet built**

The next round, in this order, with every decision it needed already taken:

1. **QR — descoped.** Links only; the printed paper and OMR keep the boxed
   paper code. The three QR items are closed on that basis.
2. **Two `apps/web` fixes — permitted, these two only.** The paper editor's
   0-based question index (`CustomPaperPanel.tsx:236` and siblings), and the
   PTM page's dead PDF call, moved to the live `GET /ptm-reports/:id/html`.
   Nothing else in `apps/web` is in scope.
3. **Mini-test builder** — a screen under "Plan the follow-up" for the unused
   `POST /teacher/mini-tests`. **Peer pairs** — Activate, Swap mentor and
   Dismiss on each suggested pair, so a teacher can overrule the engine.
4. **AI paper generator** — grade and subject filled in, the system topic
   list with multi-select, total marks, question-type mix, difficulty, into a
   draft paper from the bank. The generation itself stays [backend].
5. **Classroom modes.** *Present mode* — one question at a time, class-paced,
   class time per question recorded and shown **beside the allocation** in
   the class report's Time column. *Collective-feedback clicks* — majority
   Green / majority Orange / else Blue by show of hands, recorded **on the
   class report** as the class's band for that question, marked "show of
   hands", with no per-child bands.
6. **Reports + Modality 1.** The overall class report across all papers.
   Then *Think first, then choose*, a **per-paper delivery choice**: each
   question opens with its options hidden and a **separate think timer**,
   set **per question** by the teacher in the paper editor and confirmed at
   publish. While it runs, the question timer and the paper timer are
   **paused**; when it ends — or the student presses **"I'm ready"**, which
   is allowed once it has started — the options unlock and both timers
   resume from where they stopped. Four options: one right, three built from
   the question's common mistakes.

Still open and not in this round: the three defects (a band on questions a
child never reached, the Progress tab's paper set, the README), the paper
settings group, student charts (half-yearly vs annual needs a definition of
a term), student helplines (does a child see the answer after the paper
closes?), bucket-wise averages (an average of what?), CSV/Excel, and the
client's list below.

**2026-09-24 (afternoon) · the partly-done list, closed**

Twelve of the sixteen `[~]` items finished and verified in a browser — driven
by Playwright against the dev server, persona by persona, not read off the
source. The four still `[~]` are all blocked the same two ways: the QR (skipped
by decision) or a fix that lives in `apps/web`.

- **Closed**: the admin-console hole (the mock's `/me` ignored the URL's
  workspace — the `App.tsx` diagnosis was wrong); where marks are lost per
  step; the paper editor — TEAM with AI fill and rewrite, teacher-set time,
  word limits, maths preview, concept re-tag, Add from bank; the term report
  (PTM) derived end to end, with pressure points and the overall band
  analysis, linked and printable; bucket homework with a cap, a drafted note,
  and a Send that reaches the child's Today; the vocabulary pass; a printable
  question paper and OMR sheet; authoring for school teachers, into their own
  bank; and upload content → questions.
- **Decisions taken with the user**: skip the QR for now; school teachers
  author into their own school's bank; sent homework appears to the student;
  the four upload options read as from-content / same / similar / only-ticked.
- **My numbers, not the client's — worth their eye**: the 30-minute homework
  cap; word limits of 40 / 80 / 150; a topic counts as time pressure when half
  its questions (at least three) run over.
- **Defects found on the way, fixed**: the mock sent `markingScheme` and both
  hints to students mid-paper (rule 1); the Practice helpline and TEAM's
  scaffold linked to routes that do not exist, and "Send home" dropped the
  school's URL prefix; "Common mistakes · N in this class" printed a random
  number; the "Generate AI content" button was a no-op in the mock; a new
  manual paper opened someone else's questions, and a draft could open another
  subject's; the PTM route's per-grade fallback would have let a teacher read
  any child in a grade they had no room in; a rostered child's paper list
  offered Start on a paper their teacher's report says they sat.
- **Found, not fixable here**: `apps/web`'s paper editor numbers questions
  from 0, so "Generate AI content" fills the question above the one clicked
  (see the audit list); its PTM page still calls the dead PDF route; and the
  Progress tab counts papers the teacher side does not.
- 109 tests, up from 54. Typecheck, lint and a production build clean.

**2026-09-24 · helplines, and the defects the walkthrough found**

- **The four helplines, built.** TEAM · Watch · Practice · AI Tutor, named and
  ordered the client's way, in their own column on every question, each opening
  its own **stacking** panel — `apps/web`'s drawer allows one at a time, so
  [`HelplineStack.tsx`](src/components/HelplineStack.tsx) is prototype-local.
  Verified with three open at once.
- **`markingScheme` mocked**, so the "expected standard" the client asked for
  is on the page — whole marks that total the question exactly. Teacher-only.
- **"Send home"** composes and copies a short message of the ticked items. It
  copies; it does not send, because WhatsApp and FCM delivery were retired and
  a Send that claimed to reach a parent would be a lie.
- **Four defects fixed**: video links were a relative 404 (and the same joke
  video on all 500 questions); the hint ladder always returned its top rung, so
  light vs strong could not be demoed; one student had two surnames; the PTM
  report fell back to a different child on a bad id and seeded every child's
  bands identically.
- **One defect half-fixed**: `/platform/tenants` now refuses a school admin.
  The routing that got them there lives in `apps/web` and is off limits.
- **Still not done, and named**: the QR half of "send home" — there is no QR
  library in the monorepo and a hand-rolled encoder cannot be verified without
  a scanner. It needs a call on adding a dependency.

**2026-09-23 · P0, the class report rebuilt**

The sheet the whole call was about, taken through the client's own list of
changes. Eleven items, all of them reachable on `/teacher/analytics` today.

- **The grid the client asked for.** Plain question numbers; the band word
  dropped to a glyph; the Next action column gone (the legend says it once);
  a **Time column** — minutes set against the class average taken, with the
  variation; and the sheet **fits a 1440px screen again** with no sideways
  scroll, which it did not this morning.
- **Time is derived, not rolled.** `secondsSpentOn()` is now the one definition
  of time-on-a-question, and a test pins the class average to the average of
  the student sheets beneath it, over the children who actually reached it.
- **The foot of the sheet now plans Monday.** The client's fuller wording per
  band, the standing note, and the work order printed as the two orders it
  really is — you work Pink → Orange → Blue, they work Blue → Orange → Pink.
- **Every name opens that child's report**, including on the sheet itself, and
  the page now scrolls to the report and centres that child in the strip.
- **% of class per bucket** beneath the ramp, largest-remainder rounded so the
  five total 100.
- **The chart defect found this morning is fixed** — bars run 0–100%, so two
  topics with different question counts are finally comparable.

Deliberately **not** built: bucket-wise averages, which in this mock could only
print the five band constants. It needs a question to the client, not code.

**2026-09-23 · walkthrough**

The prototype was driven screen by screen in a browser against the dev server
— signing in as each persona and clicking, rather than reading the source. The
counts first moved **down**, which was the point: two items marked done came
back as `[~]`, and four new defects were found that no test covers, because
each of them only goes wrong once it is on screen.

- **Two `[x]` demoted, one since fixed.** "No percentiles, ranks or class
  comparisons" — the child's own sheet said "18 students slip here"; the cohort
  count is now removed from the sheet, the drawer and the row type, and a test
  fails if it returns, so that one is `[x]` again on merit. "Students needing
  most attention" stays `[~]` — correct, and unreadable at 8 children × 11
  chips.
- **One `[x]` added.** A "Graphical analysis" band-distribution chart is live
  on the class report and was in nobody's notes.
- **Four defects.** The PTM report ignores its `:studentId` and always renders
  Aarav Sharma; a school admin can open the platform console at `/admin`; one
  student has two different surnames; clicking a student's name switches the
  view without scrolling to it.
- **What held up.** Pink → per-question tutor, Orange → topic tutor, Green →
  "Mastered"; the scaffold link lands on a real four-rung ladder; the score
  chart is per subject with dates printed once and a full 0–100% axis; the
  class-teacher / subject-teacher scope banners and filtering are exactly as
  described; homework generates for all 20 children.

**2026-09-23 · built**

- **Teacher reading scope** — a class teacher reads every subject in their room,
  a subject teacher only their own. Resolved per classroom, never school-wide.
  Two personas demo it.
- **Students needing most attention** — repeat strugglers across papers, where a
  topic counts only if it came back in a second paper.
- **Peer-pairing engine** — a real matching pass: Pink never pairs, ≥40% Orange
  re-teaches instead, one mentor per learner, regenerated per paper.

**2026-09-22**

- **AI tutor and scaffolding from the student's report** — Pink opens the
  per-question tutor, Blue and Orange the topic tutor, and Orange/Pink carry a
  link into the scaffold.
- **Score line graph, per subject**, on the Progress tab, with openable points.
- **Bucket homework**, derived from each child's own action plan.
- **One student report** — the teacher's view and the child's are one component,
  so they cannot drift.

Everything above is pinned by tests in `src/mock/` —
[`actionPlans`](src/mock/actionPlans.test.ts),
[`masterySheet`](src/mock/masterySheet.test.ts),
[`paperAuthoring`](src/mock/paperAuthoring.test.ts),
[`ptmReport`](src/mock/ptmReport.test.ts),
[`contentIngest`](src/mock/contentIngest.test.ts),
[`identity`](src/mock/identity.test.ts) and
[`redaction`](src/mock/redaction.test.ts) — 109 at the last run.

## How to read the marks

| Mark          | Meaning                                                        |
| ------------- | -------------------------------------------------------------- |
| `[x]`         | Built **and reachable** in the prototype today                 |
| `[~]`         | Partly built — the line says which half                        |
| `[ ]`         | Not built                                                      |
| **⚠ ORPHAN**  | Code exists and works, but nothing routes to it — see below    |
| **[backend]** | Cannot be honestly faked with mock data; mock a screen, not it |

## Where prototype work actually lands

`apps/prototype` mounts `apps/web` — it does not fork it ([README.md](README.md)).
It also **shadows** four pages, which orphans whatever only they mounted:

| Shadowed                  | Replaced by                  | What that orphans                                                        |
| ------------------------- | ---------------------------- | ------------------------------------------------------------------------ |
| `@/pages/ReportPage`      | `MasterySheetReportPage.tsx` | `MarksBreakdown`, `MasteryDistribution`, `BucketDrillDown`, `TopicBarChart`, `TimeAnalysisChart`, `QuestionWiseTable`, `QuestionLog` |
| `@/pages/ProgressDashboardPage` | `ProgressSheetPage.tsx`      | the topic-confidence grid, effort band, `AnalyticsCard` (its score line chart was rebuilt here, per subject) |
| `@/pages/TeacherAnalyticsPage`  | `TeacherActionPlansPage.tsx` | `ClassStatsBar`, `StudentResultsTable`, `QuestionAnalysisCard`            |
| `@/pages/LoginPage`       | `PersonaLoginPage.tsx`       | —                                                                        |

The report surfaces this call is about all live here:
[`MasterySheet.tsx`](src/components/MasterySheet.tsx),
[`ClassActionPlan.tsx`](src/components/ClassActionPlan.tsx),
[`StudentProgress.tsx`](src/components/StudentProgress.tsx) and the shared
[`ActionPlanKit.tsx`](src/components/ActionPlanKit.tsx).

`HelplineDrawer`, `ReportSkeleton` and the `ds` primitives they import are real
`apps/web` components. **Importing them is fine; editing them is not.** Work
that needs a different component — the stacked side-panel, "Send home" — gets a
prototype-local one, the way `HomeworkPanel` replaced `HomeworkPreviewTable`.
That also frees it to read in the sheet's idiom rather than the older card style.

## Dead code found during this audit — decide before building on it

These are not client asks; they are drift the audit turned up, and three of
them block client asks.

- [ ] **The mini-test builder has no home.** Peer pairing and bucket homework
      were re-mounted on the action plans page on 2026-09-22, so nothing is
      blocked any more — but `POST /teacher/mini-tests` still has no screen the
      prototype can reach. It needs one, or the endpoint should go.
- [~] **`PTMReportPage` downloads a PDF that no longer exists.** It POSTs
      `/teacher/ptm-reports/:id/pdf` (`PTMReportPage.tsx:49`); the API now
      serves `GET /ptm-reports/:id/html` (Puppeteer was retired). **In the
      prototype, gone** (2026-09-24): the page is shadowed and prints instead,
      and the mock's dead `/pdf` route is deleted rather than left answering.
      **In `apps/web` it is still broken** and 404s in production.
- [x] **`/teacher/ptm/:studentId` has no link to it** — linked 2026-09-24 from
      the teacher's one-student view, as "{name}'s term report", right above
      the child it describes.
- [ ] **The Progress tab and the teacher console count different papers.**
      Found 2026-09-24. `listMasterySheets` gives a child every paper in
      their board and grade — other sections' class papers included — while
      every teacher-side read (the class plan, "most attention", now the PTM
      report) walks the papers the child's own class roster sat. So a 10-B
      child's Progress tab lists 10-A's unit tests. The PTM report takes the
      teacher side on purpose, so it agrees with the shortlist beside it.
- [ ] **README still describes `StudentActionPlan.tsx`, deleted in `989cf1a`.**
      The README text needs a pass; the teacher's "one student" view is now
      `StudentProgress`, not that component.
      Its remains are no longer all dead, though: `buildStudentActionPlan()` is
      now load-bearing — the bucket-homework generator reads it to decide what
      each child owes, and the struggler and pairing tests assert against it. So
      keep the builder. What IS still unreachable is its endpoint
      (`/teacher/student-papers/:id/action-plan`) and its print rules
      (`#cwy-student-action-plan` in `globals.css`).
- [ ] **`PeerPairingTable.tsx` is orphaned again** (2026-09-23), deliberately.
      It was replaced by [`PeerPairs.tsx`](src/components/PeerPairs.tsx), which
      pairs per student rather than per question. Its four `/peer-pairs`
      endpoints are now unused too. Delete both, or keep the table as the
      reference for the "activate / override" behaviour the new list does not
      have yet.
- [x] **Prototype video refs are bare ids** — fixed 2026-09-24. `videoSearchFor()`
      now builds an absolute URL per sub-topic, so "Watch" opens something and
      differs per topic; it replaced one bare id (`dQw4w9WgXcQ`) that resolved
      RELATIVE to the app, 404'd, and was the same joke video on all of them.
- [x] **The mock collapses the hint ladder** — fixed 2026-09-24. The support
      endpoint answered `supportFor(question, 2)` to anyone, handing back the
      full CONTENT tier on a question nobody had attempted. It now mirrors
      `routes/exam.ts:203` and keys support to the **last wrong attempt**, with
      a small per-session map so a live paper (which has no attempts on file
      until it is submitted) still climbs. No wrong attempt means no support,
      which is the point of a ladder. Light vs strong can now be demoed.
- [x] **The school admin can open the platform console by URL** — fixed
      2026-09-24, and the earlier diagnosis was wrong. The routing in
      `App.tsx:230` was never the cause: the mock's `GET /me` returned the
      persona's school membership on **every** URL. The real route
      (`routes/profile.ts`) reports the tenant the URL selects, with
      `membership: null` when the caller has none there, and AuthGate turns
      that into `/choose-workspace`. The mock now does the same
      (`accountHere()`, fed the URL's workspace by `mock/api.ts` from
      `@/lib/tenant`), so a school admin typing `/admin` at the root is
      offered their own school instead. Verified in a browser, and pinned by
      `identity.test.ts`. The `/platform/tenants` refusal stays as a second
      layer. **Related, not fixed**: a super admin's "Open workspace" still
      renders a school's console with data, where the real API would refuse
      reads without an audited support action — the mock's `/tenant-admin/*`
      handlers check nobody. The original finding: Signing in as
      School admin lands correctly on `/school/dps-rkp/admin/curriculum` — but
      typing **`/admin`** serves `/admin/schools`: every workspace on the
      platform, with other schools' student and staff counts, and **Edit /
      Suspend / Open workspace** beside each. Nothing links there from the
      school nav, so it is direct-URL only, the same class of hole as the PTM
      route. AGENTS.md is explicit that a console belonging to someone else
      answers "not found" rather than rendering, so this reads as a real
      authorization bug even though it is only the prototype's mock. Worth
      fixing here regardless: it is a screen that would be shown in a demo.
- [ ] **`apps/web`'s paper editor numbers questions from 0 — a product bug.**
      Found 2026-09-24 while building the prototype's editor, and **not fixed
      there**, because `apps/web` is off limits. `CustomPaperPanel.tsx:236`
      loads items with `detail.items.map(normalizeItem)`, and `map` hands
      `normalizeItem` the array position as the item's `index`. The API
      (`routes/teacher.ts:701`) finds the item by `item.index === index`, and
      stored items count from 1. So the cards read Q0, Q1…; "Generate AI
      content" on a card fills **the question above it**; and on the first
      card it matches nothing. One line to fix:
      `detail.items.map((item, i) => normalizeItem(item, i + 1))` at :236,
      :242, :259 and :295. The prototype's editor does exactly that.
- [x] **Three mock defects behind the paper editor** — fixed 2026-09-24.
      "Enter manually" answered with the id of the first paper on the list,
      so a new paper opened full of someone else's questions; an unknown
      paper id quietly opened the first paper; and a paper still in review
      read its questions off `ALL_PAPERS[0]`, so a Science draft could open
      full of Mathematics. A manual paper now starts blank, an upload lands
      as its own paper ready to review, an unknown id fails, and each paper
      reads its own source. Pinned in `paperAuthoring.test.ts`.
- [x] **The mock sent the marking scheme to students mid-paper** — found and
      fixed 2026-09-24. `stripQuestion()` kept its own short list of fields to
      remove, and it left five of the product's `ASSIST_FIELDS` in: both hints,
      theory, video, and — from the morning it was mocked — `markingScheme`.
      So every exam, practice and scaffold payload carried its hints up front
      and its answer scheme to the student. It now strips the product's own
      list (`@cwy/core/redaction`, aliased in on its own because `@cwy/core`'s
      entry imports Prisma). Verified on screen that the ladder still unlocks
      the light hint after a wrong first attempt — support comes from the
      attempt response, never the payload. `redaction.test.ts` fails without
      the fix.
- [x] **A student is called two different names** — fixed 2026-09-24. The
      persona said "Ishaan Verma", the roster said "Ishaan Nair". The roster
      won: two tests assert that name off it, and it is what his own report
      header and the teacher's pair-up list already printed.
- [ ] **The student sheet and the class sheet disagree about who sat what.**
      Turned up by the new timing test. One student is deliberately mid-paper,
      and `answeredQuestion()` is honoured by the class report — which counts
      them in QNA and leaves them out of the band split — but **ignored by
      `buildMasterySheet`**, which gives all 20 children a row and a band on
      all 12 questions. So that child's own report shows them a Pink on a
      question they never reached, while the class report beside it says
      nobody's fault, they ran out of time. Same bug family as the homework
      generator's, which was fixed on 2026-09-22 by reading the action plan
      instead of `binFor`. The sheet needs the same treatment: a row that is
      QNA rather than a band, which also means the footer's band counts and
      "marks waiting" stop counting questions nobody saw.
- [ ] Orphaned with no client ask attached: `MasteryBoard.tsx`,
      `ConfidenceBandTimeline.tsx`, `AnalyticsCard.tsx`.

## Ground rules

- [x] **No percentiles, ranks or class comparisons on student views.** True
      again as of 2026-09-23 — it was not when the walkthrough opened the page.
      No rank, no percentile and no class average ever reached a student
      surface, and `LandingPage` states it as a promise ("No leaderboards,
      ever"). But **"18 students slip here"** was sitting in the Common error
      analysis cell of every Orange and Pink row on the child's own sheet, and
      again in the drawer ("Skipped the unit conversion — 9 students slip
      here"). A cohort count on a student's own report is the comparison the
      client ruled out, so it is **removed** from all three render sites and
      `commonErrorFrequency` is gone from `MasterySheetRow`.
      **What stays** is what went wrong — the cell still reads "Skipped the
      unit conversion", so the column keeps its meaning and the M of TEAM is
      still surfaced. **What was not done** is a prop: this sheet *is* the
      teacher's one-student view, and a `showCohort` flag would re-open exactly
      the gap the deleted `reversed` prop used to open. A teacher who wants to
      know how many others slipped reads the class report, where the
      per-question band split and the re-teach names say it properly.
      Pinned by a test that fails if the field comes back. If the client
      actually wants the count on a child's page as a *"you are not alone"*
      signal, that is a change request against their own rule, and the honest
      version drops the number: "a common slip on this question".
- [x] **The word "remedial" appears nowhere.** Grepped clean. Keep grepping
      before merging new copy.
- [x] **Vocabulary** (2026-09-24). Before this pass, none of the five appeared
      anywhere in either app, not even "effort log" — only the `effortMetrics`
      identifier. Each is now used once, where it is the accurate name for what
      is on the screen, and checked on screen:
      **Assessment for learning** — the analytics page's own description.
      **Collective feedback** — the tag on a question where half the class
      needs it back, which is what that row is ("Collective feedback · whole
      class", replacing "Re-teach the whole class").
      **Reflective practice** — "Plan the follow-up", the part of the page
      where the sheet changes next week.
      **Metacognition** — one line on the child's own sheet: look at how you
      got each mark, first try, after a hint, or not yet.
      **Effort log** — the PTM report's practice hours.
      My placements, not the client's; each is one string to move. The
      *feature* called collective feedback (show-of-hands clicks, P2) is still
      not built.
- [x] **Helpline naming: TEAM → Watch → Practice → AI Tutor** (2026-09-24).
      The four are named the client's way, in the client's order, in their own
      **Helplines** column on every question of the class report, each opening
      its own stacking panel. Details under P0's helpline section below.
      Why one column and not four: four cost ~184px and put the sheet straight
      back into sideways scrolling, which the client asked for in the same
      breath NOT to do. One column costs 138px and keeps both asks — the four
      are still per question, still on the right, still four separate panels.
      The original finding this entry recorded: Every piece of TEAM content already exists
      per question — `tipsText`, `strongHintText`, `theoryRef`,
      `workedExamples`, `correctAnswer`, `commonErrors`, `videoRef`
      (`schema.prisma:1053-1061`, mocked at `data.ts:478-504`). The gap is the
      four-way naming and surfacing, not authoring. Read off the screen on
      2026-09-23, the sheet carries **seven** helpline columns, not six:
      Practise papers · Videos · Hints · Theory · Task cards · **Common error
      analysis** · AI tutor. Five are **inert circled counts**, not links.
      Common error analysis is inert text, but it is real content — so the
      **M of TEAM is already surfaced**, and the gap is narrower than this line
      used to say: Tips, Explanations and the Answer/expected standard are the
      three missing, plus the naming. AI tutor is the only live column.
- [x] **A QR code on every link — descoped to links only (2026-09-24, the user: "remove the QR part, just use links").** The **link** half is done (2026-09-24):
      "Send home" in every helpline panel composes and copies a shareable
      message of absolute URLs. The **QR** half is not, and it is not an
      oversight — there is still no QR dependency anywhere in the monorepo, and
      a QR is not something to eyeball. Writing an encoder by hand and shipping
      it without a scanner to read it back would mean printing a square on a
      report a school hands to parents and hoping. Two honest routes: add a
      vetted `qrcode` package to `apps/prototype`, or write the encoder and
      verify it against the spec's published test vectors. **Decided
      2026-09-24: skip the QR for now** — neither route, no dependency. The
      OMR and the printed paper carry the paper code as boxed digits instead,
      which a person and a scanner can both read. Stays `[~]` until the call
      is revisited.
- [x] ★ **Printable class report, OMR sheet and papers** (papers and OMR
      2026-09-24). The class report and both student sheets already printed.
      Every paper in the editor now has **Print paper** and **Print OMR
      sheet** ([`PrintSheets.tsx`](src/components/paper/PrintSheets.tsx)),
      each one portrait page, checked by rendering both to PDF:
      the **question paper** — school, class, subject, time allowed (from the
      per-question times), maximum marks, the paper code in boxes, each
      question with its marks and word limit, MCQ options (a)–(d), maths
      rendered — numbered as the class report numbers it, with section
      headings only when the teacher set the paper in sections;
      the **OMR** — the same paper code (the class report's own
      `paperCodeFor`, so a scanned sheet and its report agree), a two-digit
      roll-number grid, A–D bubbles per objective question, 0…max mark
      circles per subjective one (half steps when the paper uses half marks),
      a note on any question past the call's 7-circle cap, and **Filled by /
      Checked by**. Two print defects caught on the way: the app behind the
      sheet printed as nine blank pages (fixed by portalling the sheet out of
      `#root` and dropping `#root` from the flow), and the first cut regrouped
      questions into sections and printed Section A as 2, 3, 7.
      **Not done: the QR** — waiting on the dependency decision, so the code is
      printed as digits a person and a scanner can both read.
- [ ] Reuse Chapter Challenge (collective-feedback clicks, link/homework
      allocation) and iProgress (AI generator, handwritten flow, OMR/QR) —
      both live in `../CWY`, read-only.

## P0 — Class report (Report 1)

Target: [`ClassActionPlan.tsx`](src/components/ClassActionPlan.tsx). Today's
columns: Band tag · Q# · MM · Av.% · Sub-topic & descriptor (+ inline "Common
slip") · five band counts · QNA · Re-teach names · **Next action**.

### Layout

- [x] **Group by chapter → topic, even for mixed papers.** Client confirmed
      correct; keep.
- [x] **Question type, max marks, class average %, subtopic, descriptor,
      bucket distribution, names of the orange/pink students** — all present.
      Names come from `ReteachList`, and past half the class the row says
      _re-teach the whole class_ instead.
- [x] **Shapes as well as colour.** Better than asked: `BinGlyph` gives each
      band a distinct silhouette — filled disc, ring, square, triangle, hollow
      diamond — sized to read at 10px **and in greyscale**, because a printed
      report is greyscale. Already used on the class report, the rail and the
      legend.
- [x] **Question numbers as plain `1, 2, 3`** (2026-09-23). The column header
      still reads Q, because that is the column's name; the cells no longer
      repeat it on every row.
- [x] **Per-row bucket word dropped** (2026-09-23). The Band column is now the
      `BinGlyph` alone — the glyph, the row's fill and the legend at the foot
      were already saying it three times. The word survives where it is the
      only carrier: the column headers, the legend, and the glyph's `title`.
- [x] **Next action column removed** (2026-09-23). `BAND_ACTION` says the same
      sentence once in the legend instead of repeating it down every row of a
      band, and the tick box it shared a cell with moved to the re-teach names,
      which is the thing a teacher actually ticks off. `ClassQuestionRow.action`
      is deleted rather than left unread.
- [x] **Time column** (2026-09-23) — minutes set against the class average
      taken, with the variation under it and over-allocation in Orange, because
      the variation is the reading. **Derived, not rolled**: `secondsSpentOn()`
      in `data.ts` is now the single definition of time-on-a-question, the
      mastery sheet's attempt list is built from it, and a test asserts the
      class average equals the average of the student sheets beneath it —
      averaged over the children who REACHED the question, since a question
      nobody got to is QNA and counting their nought seconds would report the
      paper's hardest question as its quickest. It discriminates: the reference
      paper spreads +4% to +139%.
- [x] **The sheet fits one screen again** (2026-09-23). Measured in the same
      1440px window that failed this morning: **no horizontal overflow at all**
      — the table was 1600px against 1105px of room, and dropping Next action
      and narrowing Band to a glyph bought back more than the Time column
      spends. The only sideways scroller left on the page is the paper picker,
      which is meant to be one. **Not closed for good**: four helpline columns
      are still to come, and they will not fit without another pass.
- [x] ★ **Clicking a student's name opens their report** (2026-09-23, finished).
      **Every** name on the page now does it — the two follow-up panels, and
      now `ReteachList` on the sheet itself, which is the one the client
      pointed at. All of them go through the single `openStudent` handler.
      Two things the half-built version got wrong, both fixed: clicking a name
      flipped the tab at the top of the page **without scrolling**, leaving the
      teacher ~2300px away looking at whatever had replaced what they clicked;
      and the student strip is weakest-first and scrolls sideways, so the child
      they had just opened was usually **off the right-hand edge** and the
      teacher could not see whose report they were reading. The view scrolls
      into place and the selected card centres itself in the strip.
      Verified by clicking "Kabir Khan" in the re-teach column at 900px down:
      the tab flips, the student section lands in view, and Kabir's card is
      centred and selected in the strip.

### Helpline columns (right side, per question)

- [x] **TEAM** (2026-09-24) — all four parts, in the client's own order, in a
      panel opened from any question on the class report. **T**: the light hint
      then the strong one, labelled as the ladder rungs they are. **E**: the
      theory reference, the three worked-example steps, and ★ a link straight
      into the scaffold for that sub-topic, which is the client's addition —
      Orange and Pink need building up, not the theory page a Green student
      skims. **A**: the answer AND its expected standard. **M**: the common
      mistakes, each with how many of *this* class made it.
      The `markingScheme` caveat is **resolved** — it is now mocked, split into
      whole marks that total the question exactly, because a scheme whose parts
      do not add up is the first thing a teacher checks. It is safe on this
      surface for one reason and the panel says so out loud: a class report is
      a teacher's document, read after the paper closed. The endpoint behind it
      is teacher-only and must never back a student screen.
- [x] **Watch** (2026-09-24) — three framings per sub-topic, as asked:
      explained from scratch, worked board questions, a five-minute revision.
      Each is a real absolute URL that opens.
      **"Teacher picks" is now built**, which was the half that mattered: a
      Pick button per video keeps it for that sub-topic, and the choice sticks
      across a reload, so the two or three a teacher has vetted are already
      marked next time anyone opens it.
      **The library behind it is still `[backend]`** and the panel says so in
      its own footnote — the links are *searches*, not a checked-over shelf.
      Dressing a search up as curation would be the one thing here that lies.
- [x] **Practice** (2026-09-24) — three per question: the topic in Practice,
      the past board questions for that chapter, and this week's generated
      sheet. **Corrected the same afternoon**: this line used to say each
      pointed at a route the prototype serves, and two did not —
      `/practice/topic/:id` and `/practice/weekly` are not routes. Worse, a
      teacher clicking any of them (or TEAM's "Open the scaffold") hit "Page
      not found", because student routes are closed to the teacher's role.
      They are now shown as **the student's link**, not as navigation; ticked,
      they go into Send home as full URLs built with `tenantPath`, so a school
      child's link carries `/school/<slug>` — built from the origin alone it
      opened the wrong workspace. All four checked opening as the student.
      **"Assignable as homework" is wired** (2026-09-24): Pick assigns an item
      to the sub-topic, and the homework generator gives it to exactly the
      children who are Orange or Pink on it — one teacher decision, applied to
      the children the sheet says need it and to nobody else. Ticking the box
      instead adds it to "Send home".
      **Still open**: ★ workbooks and authored worksheets do not exist as
      artefacts to point at.
- [x] **AI Tutor — done on the student's report** (2026-09-22). The drawer now
      opens the real tutor instead of a canned prompt string: **Pink** rows get
      the per-question `AITutorPanel` (`POST /tutor/session`), **Blue and
      Orange** get `AITutorTopicPanel` (`POST /tutor/topic`). The split is not
      cosmetic — `routes/tutor.ts:86` re-reads the task card every turn and
      403s anything that is not Pink, so one panel everywhere would have worked
      in the prototype and failed in the product. Green and Purple still read
      "Mastered". The `aiTutorPrompt` field it replaced is deleted.
      **The class report's own AI Tutor is now there too** (2026-09-24), as the
      fourth helpline on every question. It opens `AITutorTopicPanel`, not the
      per-question one: `/tutor/session` is gated on the *student's* Pink task
      card, so a teacher asking about a question the class found hard is a topic
      conversation, not that student's.
- [ ] Resource sourcing from popular `.edu` sources, Khan as one of several.
      **[backend]**
- [x] **Stacked side panels with "Send home"** (2026-09-24).
      [`HelplineStack.tsx`](src/components/HelplineStack.tsx) is prototype-local
      because `apps/web`'s `HelplineDrawer` takes a single `open` boolean —
      opening the theory shut the tips, which is the wrong shape for a teacher
      planning a re-teach with the explanation open beside the mistakes. Panels
      now **stack**, cascading 28px with the newest on top; verified with three
      open at once.
      **"Send home" is built and deliberately honest**: tick one or two items in
      any panel and it composes a short message — the topic, the ticked links,
      and the scaffold URL — and copies it. It **copies; it does not send**.
      WhatsApp and FCM delivery were retired from this codebase, so a Send that
      claimed to reach a parent would be a lie on the one screen that must not
      have one. The teacher pastes it into the group they already use.
      **Still open: the QR** — skipped for now by decision (2026-09-24); see
      the QR entry under Ground rules. The links themselves were fixed the
      same day: they now carry the school's `/school/<slug>` prefix and point
      at routes that exist.

### Bottom legend

- [x] **Colour key with meaning and action.** `BandLegend` renders it from
      `BAND_ACTION`, and the wording already matches the client's on four of
      five: Green "Maintain with practice", Purple "Drill for speed — the
      method is already there", Blue "Fix with peer support", Orange
      "Demonstrate — teach it a different way", Pink "Re-teach from the basics".
- [x] **The client's fuller wording, folded in** (2026-09-23) — a new
      `BAND_ACTION_FULL` the legend reads, with Blue carrying task cards and
      tips, Orange leading with **peer support before** the theory and solved
      examples, and Pink saying the scaffolding is read first with the AI tutor
      on hand. `BAND_ACTION` stays as the one-line form for anywhere a column
      is one line wide; nothing derives from either, they are display strings.
- [x] **The standing note** (2026-09-23), under the five bands: videos and
      practice sheets are on every question in every band, and Green and Purple
      keep practising. It is the sentence that stops Green reading as "nothing
      to do here".
- [x] **The work order** (2026-09-23), and it is printed as two orders because
      it is two: **You work** Pink → Orange → Blue, **They work** Blue → Orange
      → Pink, then revisit Green and Purple. Drawn with the band glyphs, so the
      direction survives greyscale and a printed sheet.

### Summary block and actions

- [x] **Topic-wise averages** — per-chapter "Chapter average" and overall
      "Class average" footers, plus the ranked topic bars and "Start here".
- [x] **A band-distribution chart, and nobody had written it down.** The
      walkthrough turned up a **"Graphical analysis"** block on the class
      report — "How the class split across the five bands, topic by topic" — a
      horizontal stacked bar per topic in the five band colours, with the
      `BinGlyph` shapes carried into the legend so it survives greyscale. It is
      reachable and it works. No entry in this file mentioned it, and the P1
      line claiming every report chart is orphaned by the shadowing was wrong
      because of it.
      **The defect it shipped with is fixed** (2026-09-23). Bar length was
      questions × students, so Real numbers (5 questions) drew ~2.5× the bar of
      Polynomials (3 questions) at identical class performance, on a bare axis
      running to 120 — and length across rows is the one thing a stacked bar
      invites you to compare. Every bar now runs **0–100%**, which is the
      part-to-whole question the title actually asks; the counts move to the
      tooltip, which reports both ("Pink: 6 of 22 · 27%").
- [x] **% of class per bucket, as a number** (2026-09-23). The ramp keeps its
      strip and now carries the five shares beneath it, each behind its own
      glyph so the number and the band are tied without relying on colour. The
      counts are still there, in the `title`. Rounded by **largest remainder**
      so the five total 100 — five independently rounded percentages adding to
      99 is exactly the kind of thing a teacher spots and then distrusts the
      rest of the sheet over.
- [ ] Bucket-wise averages (as opposed to the current bucket *counts*).
      **Deliberately not built, because in this mock it would be a lie of a
      number.** A band IS a mark fraction here — Green and Purple 100%, Blue
      50%, Orange 25%, Pink 0% — so "the average of the children in Orange"
      can only ever print 25%, on every question, on every paper. Five
      constants dressed as findings. Ask the client what the average is meant
      to be OF (marks lost per band? time per band? attempts?) before building
      it; there is a real question in there, but it is not this one.
- [x] **"Students needing most attention" (repeat strugglers across papers)**
      (2026-09-23). Built and **derived, not faked**: `listRepeatStrugglers()`
      walks every paper in scope and asks which topics come BACK for the same
      child. The bar is the same topic Orange or Pink in **two or more separate
      papers** — four Orange questions on one topic in one paper is one bad
      chapter, not four strikes — so a one-off never reaches the list. Ranked by
      how many topics recur, then by questions owed, then by average.
      Shown in "Plan the follow-up" with each child's recurring topics named and
      the paper count beside them; clicking a name opens that child's own
      report. Scoped like every other teacher read, so a subject teacher is not
      handed a child's Mathematics history. A test pins that the averages agree
      with the per-paper plans they are summed from.
      **Readable as of 2026-09-24**, which it was not: it listed 8 children with
      10–11 chips each, nearly all "5 papers". Three changes, and the third was
      the real one:
      1. The per-paper bar is now a **majority** — a topic counts as struggled
         in a paper only if most of its questions there went wrong. One Orange
         among four is a slip, and counting it marked every topic every time.
      2. The recurrence bar is a **share of the papers that asked it**
         (`RECUR_SHARE`, 0.8 — wrong four times in five), not a raw count of
         two, so it says something about the child rather than about how many
         papers the term happened to contain. The list caps at six children
         (`MOST_ATTENTION_LIMIT`) and names each child's worst three topics,
         counting the rest as "+N more".
      3. **The mock had no signal to find.** `binFor` was a flat 20% across all
         five bands for every child on every question, so everyone averaged
         59–67% and everyone recurred on everything — no threshold could have
         rescued it. Each child now has a couple of genuinely shaky chapters
         and a few strong ones (`standingOn`, `BAND_ODDS`), deterministic from
         their id. This is the change that makes the strugglers list, the
         pairing, the per-subject trends and the class chart mean anything.
      A test pins the cap and the share. **Still worth the client's eye**: 0.8
      is my number, not theirs.
- [x] **"Pair-up suggestions"** (2026-09-23) — a real engine, not a stub. Sits
      in "Plan the follow-up" directly below the strugglers panel, as the client
      placed it, and reads "Sunita → Surya" with the questions the two are meant
      to sit down over. Rules and tests are under P1 below.
      Still open: nothing is persisted, so a teacher cannot yet overrule a pair.
      Three things the walkthrough showed that the tests do not catch, all on
      one Mathematics unit test in 10-A: it produces **20 pairs for a class of
      20**, so essentially every child is somebody's learner and the "five
      minutes at the end of the lesson" framing does not survive contact;
      **Diya Iyer is mentor to four** different children, so the `load`
      tie-break is not visibly spreading the work; and **Aarav → Diya and
      Diya → Aarav are both listed**, which is defensible per question but
      reads as a mistake to the teacher reading it out. Decide whether a
      learner cap, a mentor cap, or collapsing reciprocal pairs into one
      "work together on …" row is the fix.
- [x] **Bucket-based homework** — **no longer orphaned** (2026-09-22). A
      "Generate homework" button sits beside the pairing table, and the preview
      is [`HomeworkPanel.tsx`](src/components/HomeworkPanel.tsx), written here
      rather than reused, so it reads in the sheet's own idiom and names every
      child. One row per student — items, total minutes, the bands that need
      the teacher first — expandable to drop an item before it goes out.
      The generator was rewritten to read each child's **own action plan**, so
      a Pink question earns a scaffold, Orange the re-teach video, Blue a
      practice question and Purple a speed drill. A question nobody reached
      earns nothing, because that is QNA on the sheet above, not a band —
      a test now pins that, having caught the opposite.
      **The badges mean something again** (2026-09-24). Fired on a single
      question of the band they landed on **18 of 20 rows**, so the flag that
      says *don't send this one yet* was on almost everybody. They now need the
      band to be a real share of that child's paper (`NEEDS_TEACHER_SHARE`, a
      quarter — two questions on an eight-question paper). Measured after:
      8 of 20 and 12 of 20, which is a flag again. A test pins it.
      **Finished 2026-09-24** — the three things still open:
      1. **A cap**, 30 minutes a child (`HOMEWORK_CAP_SECONDS` — my number,
         not the client's). The list is worked in the report's own student
         order, Blue → Orange → Pink → speed drills, with anything the
         teacher assigned by hand first; what does not fit is **held back
         and counted** on the row ("3 held"), never silently dropped. The
         reference paper went from ~50 min a child to ~28.
      2. **A drafted note** per child, in the teacher's voice, written from the
         list — topics named, minutes stated, and, for a Pink-heavy child,
         "we will go through the ones you did not start together in class
         first". Editable in the row before sending.
      3. **Send reaches the child.** It sends the list as the teacher left it
         (items dropped, note reworded), keyed paper × child so sending again
         replaces, and it lands as a banner on the child's **Today** and the
         full list on **Assigned papers**, each item linking to where the work
         is. Today is shadowed by *wrapping* the product page, not copying it.
         Kept in this browser's storage, because the demo is a persona switch
         and that is a page load. **[backend]**: the product's Send only
         flips a status, and there is no student-side homework read at all.
      Verified end to end: Priya edits Ishaan's note and sends; as Ishaan,
      Today shows "Homework from Priya Nair · 4 things · about 27 min" and
      Assigned papers shows her note and the four linked items. The same walk
      caught two defects, both fixed: Blue items read "practise this topic"
      (no sub-topic on them), and a rostered child's paper list handed out
      Start / Resume for demo variety — so homework from a paper sat beside a
      Start button on that paper. A rostered child's list now follows the
      teacher side; the B2C student, on no roster, keeps the spread.
      Five tests added.
- [x] **Students reach scaffolding and AI from their own report** (2026-09-22).
      Orange and Pink rows now carry a "Rebuild … from the basics" link into
      `/learn/basics/:subtopicId`, beside the tutor panel above — so a student
      leaves the sheet for the scaffold or the tutor without a teacher in the
      loop.

## P0 dependencies (data the report needs)

- [x] **A full TEAM section per question in the paper editor** (2026-09-24).
      The editor is now prototype-local —
      [`PaperEditor.tsx`](src/components/paper/PaperEditor.tsx), aliased over
      `@/components/teacher/CustomPaperPanel`, same props and flow — and the
      two hint fields are one TEAM block: **T** light + strong hint, **E** a
      line of theory and the worked steps, **A** the model answer plus a
      marking-scheme editor that says whether it totals the question, **M**
      common mistakes. Publish warns when a scheme does not add up.
- [x] **"Generate TEAM with AI", output editable** (2026-09-24). Fills what is
      blank and leaves what the teacher wrote; **↻ Rewrite** on any one part,
      or "Regenerate all four" with a confirm; each regenerate reads
      differently. Whatever the AI wrote carries an "AI draft — review" tag
      until the teacher edits it. An MCQ key is never guessed. Before this
      the mock's `generate-content` returned the paper unchanged — the
      button did nothing at all in the prototype. The model and rules are in
      [`paperAuthoring.ts`](src/mock/paperAuthoring.ts), pinned by
      `paperAuthoring.test.ts`. **[backend]** to store: the product's
      `CustomPaperItem` has none of the TEAM fields.
- [x] ★ **Time allocated per question, plus time taken** (2026-09-24). Capture
      was already solid (client stopwatch, server override from
      `QuestionTiming`, capped at 2×), and the class-level half landed with the
      class report's Time column on 09-23. The missing half — **a teacher
      setting it** — is a Time field on every question, defaulting to the
      product's own publish rule (`allocatedSecondsFor`, copied because its
      module imports Prisma), marked "set by you · reset" once changed, with
      the paper's total minutes in the toolbar. Note: the mock bank's own
      questions still use 60 s a mark, not that rule — drift in `data.ts`.
- [x] ★ **Content authoring entry point** (2026-09-24). **The earlier version
      of this line was wrong**: it said "Author" was in the class teacher's
      sidebar and the page rendered for her. Both are gated on `isFirstParty`
      in `apps/web`, so Priya — at `/school/dps-rkp` — had no Author entry and
      got "not found" at `/teacher/author`; only the CWY teacher could author.
      Decided with the user: school teachers author too, **into their own
      school's bank**. The prototype now shadows the sidebar
      ([`AppShell.tsx`](src/components/AppShell.tsx)) and the page
      ([`AuthorQuestionPage.tsx`](src/pages/AuthorQuestionPage.tsx)), which
      edits the question with **the paper editor's own `PaperItemEditor`** —
      type, marks, **time** (the `allocatedSeconds` the old page could not
      set), word limit, maths preview, TEAM with AI, the concept tag and
      re-tag — plus **Also tests**, a multi-select for a question that spans
      sub-topics (tags, not a second home: the sheet files a question under
      one). Saved questions are **kept** (the old route kept nothing) and come
      back in "Add from bank" marked "Authored by you" — in the school they
      were written in and nowhere else; a test pins that CWY's shared bank and
      another school never see them. Verified end to end as Priya.
      **[backend]**: the product has no route for a school teacher to author
      into their own bank, and nothing stores authored TEAM.

## Teacher reading scope — class teacher vs subject teacher

- [x] **A class teacher reads every subject in their class; a subject teacher
      reads only their own** (2026-09-22). Before this, `/teacher/class-plans`
      returned every paper in the board and grade to anyone — a Science teacher
      could open the whole school's Mathematics.
      Class teacher is **not a role** (a person holds one role per workspace and
      both are `TEACHER`); it is a relationship to one classroom, held in
      `CLASS_TEACHER_OF` and resolved per room, never school-wide. Being class
      teacher of 10-A grants nothing in 10-B — a test pins exactly that.
      The console states the scope out loud ("Class teacher · CBSE Grade 10 A —
      every subject in your class" / "Reading Science only"), because a teacher
      who cannot find a subject needs to know it is not theirs rather than
      assume the papers are missing.
      Two personas demo it: **Priya Nair**, class teacher of 10-A who teaches
      only Mathematics but reads all four subjects, and **Sunil Kulkarni**, who
      reads Science and nothing else. The scope also filters the per-student
      report, so a subject teacher opening a child sees that child's Science
      trend and sheets only.
      Still open: this is enforced in the prototype's mock only. The real API
      applies its own rules, which this has not touched.

## P1 — Peer-pairing engine

**Built 2026-09-23** — `buildPeerPairing()` is a real matching pass over the
paper, and [`PeerPairs.tsx`](src/components/PeerPairs.tsx) renders it as the
"Sunita → Surya" list the client asked for. The old per-question
`PeerPairingTable` is no longer mounted: it modelled one helper → several
learners, which leaves a teacher to work out who that pairs with whom, and its
`generate` was a `{ok:true}` stub over a static slice.

- [x] Per student, collect wrong questions — including Green-overall students
      with Orange questions. Done per question, so a strong child with one
      Orange still gets paired for that one.
- [x] Match to a peer who got them right, and give each learner **one** mentor:
      the one covering most of what they owe. Two mentors for three questions is
      two conversations to arrange, and the five minutes this fits into has room
      for one. Ties break on mentor load, so one strong child is not handed the
      whole class; anything left uncovered is named as still yours.
- [x] Scope to Blue and Orange, Orange first. **Pink never pairs** — handing a
      peer to a child who never started is how a struggling child gets quietly
      parked.
- [x] **Re-teach trigger at ≥40% Orange** — `RETEACH_SHARE`. Those questions are
      pulled out of pairing entirely and listed on their own, because there are
      not enough people who solved them to go round. Note the separate
      `wholeClass` flag on the class sheet still fires at 50%; they answer
      different questions, and whether they should agree is still open.
- [x] Regenerated per paper, so nobody carries a mentor or learner label between
      papers — a test asserts two papers do not produce the same mentors.
- [x] Output is the plain "Sunita → Surya" list, with the questions the two are
      meant to sit down over.
- Seven tests pin the rules above. Still open: none of this is persisted —
      "activate" and the teacher's manual override are not built, so a teacher
      cannot yet overrule a suggested pair.

## P1 — Student reports

- [x] **Chapter → subtopic → descriptor per student** — the mastery sheet, with
      the five bands as the reading order.
- [x] **Switching between students** — the horizontal student strip on
      `TeacherActionPlansPage` (weakest first, with percentage and band ramp).
      A strip, not tabs; confirm that satisfies the ask.
- [x] **No class comparison anywhere.**
- [x] **Teacher's view is an exact copy of the student's** (2026-09-22). Both
      surfaces now render one component,
      [`StudentProgress.tsx`](src/components/StudentProgress.tsx) — subject
      tabs, score trend, paper cards and the sheet — so the teacher opens the
      page the child is already reading. The `reversed` prop that flipped the
      teacher's bands Pink-first is **deleted**: leading with the weakest band
      made the PTM two people reading different documents. The teacher's copy
      differs in exactly two ways, both deliberate: whose name is on it, and
      which subjects they may open (see below).
- [x] **Line graph of scores across papers, per subject** (2026-09-22). On the
      Progress tab above the paper cards: percentage per paper, oldest on the
      left so it reads the way a term does, the picked paper's dot drawn filled,
      and clicking a point selects that paper and renders its sheet below — so
      the trend stays openable rather than a number to feel bad about.
      **It is cut by subject**, and a subject tab row drives the chart, the
      paper cards and the sheet together: a Maths paper and an English paper are
      not two points on one trend, and joining them drew a line out of the
      timetable rather than out of the work. One subject at a time also means
      the title names the line, so there is no legend and no second palette —
      the five band colours are spoken for, and a Green line would read as
      mastered. Repeated dates print once (several papers are set on one day).
      No class line, no cohort band: the only comparison is with the student's
      own earlier papers.
- [ ] **Bar charts + radial charts, half-yearly vs annual, with progress
      points.** Corrected 2026-09-23: **one report bar chart is reachable** —
      the class report's "Graphical analysis" stack (see P0 above) — so the
      blanket claim that the shadowing orphans every one of them was wrong.
      What is still true is that it is the **only** one, it is on the class
      side, and **the student has no bar or radial of their own** beyond the
      score line; the only reachable radial anywhere is the garden `Ring`.
      Half-yearly vs annual comparison does not exist at all — the only term
      notion is a `Term1/Term2` string in a PTM filename.
- [ ] Student helplines: TEAM, Watch, Practice, AI Tutor — same gap as the
      class report.

## P1 — Overall (cumulative) reports

- [x] **Overall student report across all papers** (2026-09-24). The PTM
      report at `/teacher/ptm/:studentId`, now prototype-local
      ([`PTMReportPage.tsx`](src/pages/PTMReportPage.tsx)), linked from the
      one-student view, printable, and **derived end to end** from the papers
      the child's class sat (`buildPtmReport`): the **overall band analysis**
      across every question, subject by subject first → latest, **pressure
      points** — the child's recurring topics, read from the very tally
      "Students needing most attention" uses (`repeatTopicsFor`, pulled out
      of `listRepeatStrugglers`), plus time pressure — each topic's movement,
      strengths, growth areas, and next steps written from those. Only the
      effort-log hours are seeded, since no paper records practice time.
      Scoped on the child's **own room**: a subject teacher's copy covers
      their subject and says so on the page; a class teacher's is the whole
      child; a child in a room you do not teach is refused. Eight tests in
      `ptmReport.test.ts`, one of which caught the class teacher's copy
      calling itself partial. Still open: whether this IS the client's
      "overall student report" — it is on the open-questions list.
      The history of the earlier page, for the record:
      **Two things about it were wrong, both fixed 2026-09-24.** My walkthrough
      note that it "ignores its `:studentId`" was itself wrong — I probed with
      ids (`stu_03`) that this mock does not use; a real id resolved fine. What
      was actually broken was worse in one way and milder in another:
      an **unknown** id fell back to `STUDENTS[0]`, so a bad link produced a
      complete, confident report about a *different child* under the requested
      child's URL, with the wrong name on the page a parent is handed — it now
      fails instead; and the progress bands were seeded on the **chapter only**,
      so every child in the school genuinely did open the same report. Seeded
      on the child as well now.
      Its chapters were also all Mathematics — the first six in the tree — so a
      "whole child" report for a parents' evening only ever discussed Maths. It
      now spans the subjects the child actually sits. (All three superseded
      the same afternoon by the derived report above.)
- [ ] **Overall class report across all papers.** Does not exist —
      `/teacher/class-plans` lists papers, and every class view is one paper.
      **[backend]** for real aggregation; summable from existing mock data.

## P1 — Paper creation (core)

Reachable today: `/teacher/papers` (list, filters, reopen), `/teacher/papers/new`,
`/teacher/papers/:paperId/edit` (`CustomPaperPanel`).

- [x] A paper-creation and editing screen exists and is clickable.
- [x] **Everything editable after generation, including marks** (0.5 steps),
      then Save draft / Publish; published papers go read-only.
- [x] **Replace a question with her own, typed** — add, remove, edit rows.
- [x] **Paper repository** — saved papers reopen and edit, filtered by status
      and classroom.
- [x] PDF upload and manual entry as input methods.
- [x] Publish now, and park as a draft.
- [x] **Question type with word limits** (2026-09-24). Each written type
      carries "Answer in ≤ N words" — 40 / 80 / 150 for short / medium / long,
      the CBSE pattern and **my defaults, not the client's** — editable per
      question, and the model answer's own count is shown against it (a
      formula in `$…$` counts as one word). Shown to the teacher only: the
      student's exam card is `apps/web` and does not print it yet.
- [x] **Concept tagging by AI, with a pencil and a re-tag** (2026-09-24). The
      concept is a tag on the syllabus — sub-topic · topic — not a loose
      label. **✎ Change** picks from the subject's sub-topics, grouped by
      topic; **↻ Re-tag with AI** re-reads the question and says when its
      pick is a guess rather than a reading. The first test run caught the
      tagger ignoring short words, which are the signal (HCF, LCM, GST).
- [x] **Equations preview** (2026-09-24). Question, explanation and answer
      each render their `$…$` live beneath the field, with the product's own
      `MathText`, so a typo is found before a student meets it.
- [x] **Question bank — browse and reuse** (2026-09-24). "+ Add from bank" in
      the editor searches the bank within the paper's subject by text, topic
      and type, marks what is already in the paper, and adds a question with
      its TEAM already written. Questions authored this session join the
      bank (see Content authoring).
- [ ] **AI paper generator** — grade/subject pre-filled, ★ system topic list,
      multi-select topics, total marks, question-type mix, difficulty
      checkboxes. Nothing like it exists; the new-paper form collects title,
      classroom and subject only. **[backend]**
- [ ] Teacher-added custom topics saved to her own space.
- [ ] Per-question "give me another" regenerate.
- [ ] Replace a question by scan/OCR. OCR exists only for **student answers**,
      and its presign requires a `studentPaperId` + `questionId`.
- [ ] Half-mark vs full-mark setting per paper (feeds OMR).
- [ ] Auto-suggested paper names, variants labelled A/B/C.
- [ ] CSV/Excel upload.
- [ ] Schedule publishing, reminders, ≥1 day notice, surprise-test flag.
- [ ] Delivery choice: computer lab, on-screen at home, printable PDF,
      send-home mobile quiz link.

## P2 — Paper creation extras

- [x] **Flagged-questions segment.** `/teacher/reports` → `ReviewQueuePage`:
      student flags via `POST /questions/:id/report`, teacher sees the queue
      with reason and note, fixes the answer key inline, then resolves or
      dismisses — exactly the ticket behaviour asked for.
- [x] **Upload content → questions** (2026-09-24). A third way to start a paper
      in the new-paper form — **From your content** — beside the product's two
      ([`TeacherPapersPage.tsx`](src/pages/TeacherPapersPage.tsx) wraps the
      product page; only `/new` is its own). Input: pasted notes, or a chapter
      or 3–4 page booklet as PDF or photos, and the topic it covers. The four
      options, read with the user as: **from this content** (new questions
      from what it states, the material as the answer), **the same** (the
      questions it already asks), **similar** (those with new numbers or a new
      example), and **only ticked** — a review list, everything ticked, each
      row showing where in the material it came from and its tag; only the
      ticked ones become the paper, which opens ready to review with TEAM to
      fill. Verified: notes pasted, three found, one unticked, the editor
      opened on exactly two.
      **Honest limit, said on the page**: pasted text is really read; a PDF or
      image cannot be read in the browser, so the topic's bank stands in for
      what a reader would find. The reader itself is **[backend]**.
      The walk caught three defects: a notes heading glued itself to the first
      sentence; the tagger needed whole words ("rational" never found
      Irrational numbers); and "of" was not a stopword, so "Zeroes of a
      polynomial" matched nearly everything and called it sure. Guesses now
      say "best guess — check it". Ten tests in `contentIngest.test.ts`.
      Note that "similar" is naive by nature here — moving √2 to √4 changes
      the answer — which is what the ticking step is for.
- [ ] Per-question images (question + supporting), auto-generated SVG the
      teacher can replace.
- [ ] Formula library, image library, subject-specific drag-and-drop editor.

## P2 — Modality 2 (teacher-led, board)

- [x] **Teacher analytics showing where to re-teach** — the class action plan
      is this: topics ranked, "Start here" for the weakest, per-question band
      distribution, the names the re-teach is for, and a whole-class flag.
- [x] **Stepwise marking key, with where the marks are lost** (2026-09-24).
      The scheme has been mocked and shown in TEAM's Answer section since the
      morning; each step now also says **how many in this class lost it**.
      Derived, not rolled: step marking awards a scheme's parts in order, so a
      child's band fixes their marks and therefore the steps they hold — the
      last step is lost by exactly the children the row shows below full
      marks. Checked on screen against Q4 of the reference paper (Pink 3 ·
      Orange 2 · Blue 7 → "lost by 3", "lost by 12").
      The same pass fixed the **Common mistakes** counts beside it: they
      printed the bank's rolled number as "N in this class", so a question
      four children got wrong could claim seventeen made one slip. They now
      split the children who actually dropped marks across the listed slips
      (`largestRemainder`, now shared with the band-share row, which had its
      own inline copy). `ClassQuestionRow.commonErrorFrequency`, set and never
      read, is deleted. Five tests pin it. The product's own `markingScheme`
      is still redacted from every client payload; this is the prototype's
      teacher-only surface.
- [ ] **Present mode** — one question at a time, class-paced, class time per
      question recorded. Zero hits repo-wide.
- [ ] **Collective-feedback clicks** (majority green / majority orange / else
      blue, by show of hands). Does not exist — port from Chapter Challenge.
- [ ] Physical process alongside (notebook swap, peer colour circles, candle
      effort log). **Confirm whether any software support is wanted.**

## P2 — Modality 3 (printed paper + OMR)

As of 2026-09-24 the prototype **prints** an OMR sheet per paper (below). Nothing
reads one back — no scanning, no QR, no upload — and `apps/web` and `packages/`
still have no OMR at all.

- [x] Auto-generated OMR per paper with paper code (QR descoped 2026-09-24 — links only); objective choices +
      subjective mark circles (0…max; half marks → up to 7 circles, so
      subjective caps at 3 marks). **Printable sheet built** (2026-09-24, see
      Ground rules): paper code, choices, mark circles, the 7-circle cap
      flagged. **Not built**: the QR, and anything that reads a sheet back.
- [x] "Filled by" and "Checked by" second-peer signature fields — on the
      printed OMR sheet (2026-09-24). Printed only; nothing records who
      filled or checked a sheet, because there is no scan to attach it to.
- [ ] Mobile batch scanning, ambiguous-mark review, ~5 min for 50 sheets.
      **[backend + device camera]** — static mocks only in a prototype.
- [ ] Error counts per peer filler.
- [ ] Upload → instant reports for all students.
- [ ] Parent sharing now or scheduled, auto links by WhatsApp/email. Note
      WhatsApp delivery was explicitly retired from this codebase.
- [ ] Collective feedback for the MCQ section by show of hands.

## P3 — Modality 1 (on-screen subjective → objective)

Does not exist: MCQ options render immediately, there is no lock timer and no
option-generation endpoint. The **attempt ladder it would sit on is real and
complete** — attempt 1 → 2 unlocks a hint, 3 unlocks video + theory, then the
answer lands in a band, with a scaffold reveal on Pink.

- [ ] Timed screen: question shown without options, options locked for a
      minimum time.
- [ ] AI-generated options, even for essays — one correct, the rest built from
      common errors (missing keywords, wrong order). **[backend]**
- [ ] Pick the closest option → error-type analysis → bucket.

## P3 — Modality 4 (legacy handwritten paper)

- [ ] Answer-key-only entry: topic (mandatory), subtopic/descriptor (optional),
      type, correct option, marks → QR + OMR. Exists in iProgress. **Client
      said it may no longer be needed — confirm before porting.**

## Open questions for the client

- [ ] **What threshold makes a shortlist a shortlist?** Three panels — repeat
      strugglers, the homework "needs you first" badge, and the re-teach
      trigger — all currently fire on nearly every row, so each one stops
      guiding anybody. They probably want one agreed rule, not three.
- [ ] Final bucket mapping after the mid-call correction (Blue = task cards +
      tips; Orange = theory + explanations + examples?).
- [ ] Re-teach threshold: the code fires at **50%** today. Is 40% the Orange
      trigger, and does 70% — or any Pink — always trigger regardless?
- [ ] Pairing edge cases: no peer covers ≥2 wrong questions; cap on mentees per
      mentor?
- [ ] OMR's 3-mark cap on subjective questions: how are 4–5 mark questions
      handled?
- [ ] Is Modality 4 still in scope?
- [ ] Final app name ("C double Y"?) and whether scanning lives in the existing
      iProgress app.
- [ ] Flagged questions — **already built** (`/teacher/reports`); confirm it is
      what was meant before anything new is scoped.
- [ ] Approved `.edu` sources and licensing for embedded videos and practice
      material.
- [x] **Answered by the build, 2026-09-22** — the literal score line chart is back, per subject, on the Progress tab. Was: Is the Progress paper-card strip an acceptable stand-in for the score
      line chart, or is the literal graph wanted back?
- [ ] Should the teacher's one-student view keep the class-average column the
      deleted `StudentActionPlan` carried, or stay an exact copy of the child's
      sheet?
- [ ] Is the PTM report the "overall student report", or a separate thing?
- [ ] Client said more ideas may follow — keep this backlog open.
