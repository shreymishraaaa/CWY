# @cwy/prototype — the clickable prototype

A no-backend copy of the product for demos, walkthroughs and design review. It
runs on **port 3100** and needs no database, no Redis, no API and no login.

```bash
pnpm prototype          # from the repo root
```

## It mounts `apps/web`, it does not copy it

There is no second set of screens here. Every page, shell and component is
imported straight out of `../web/src` through the `@` alias in
[vite.config.ts](vite.config.ts), and only the handful of modules that talk to
the outside world are shadowed by a mock with the same shape:

| Shadowed module                 | Replaced by                                           |
| ------------------------------- | ----------------------------------------------------- |
| `@/lib/api`                     | `src/mock/api.ts` — an in-memory API, ~140ms latency  |
| `@/lib/authClient`              | `src/mock/authClient.ts` — a persona, not a session   |
| `@/lib/apiOrigin`               | the current origin                                    |
| `@/pages/LoginPage`             | `src/pages/PersonaLoginPage.tsx` — a "log in as" menu |
| `@/pages/ReportPage`            | `src/pages/MasterySheetReportPage.tsx` — see below    |
| `@/pages/ProgressDashboardPage` | `src/pages/ProgressSheetPage.tsx` — see below         |
| `@/pages/TeacherAnalyticsPage`  | `src/pages/TeacherActionPlansPage.tsx` — see below    |
| `@/hooks/useExamEvents`         | a no-op; the mock grades attempts inline              |

So a screen here cannot drift from the product — it **is** the product's screen
with a fake network underneath. The corollary: a change to `apps/web` that adds
an endpoint needs a handler added to `src/mock/handlers.ts`, or that screen shows
its own error state and logs `[prototype] no mock for GET /…` to the console.

## Signing in

`/login` (and the landing page's "Sign in") shows the personas in two groups:

- **CWY · the platform's own workspace** — platform super admin, at the root
  domain. The B2C student is off the menu; the email sign-in form still lands
  you as them.
- **A school · Delhi Public School, R. K. Puram** — school admin, school
  teacher, school student. Picking one navigates to `/school/dps-rkp/…`, because
  the workspace is resolved from the URL once per page load, exactly as it is in
  the product.

The chosen persona is a canned `AccountDTO` in localStorage — the same shape
`GET /me` returns — so every route guard, sidebar and role badge behaves as it
would for that real person. The **Prototype** button in the bottom-right corner
switches persona from anywhere.

## The mock world

`src/mock/data.ts` builds it once at module load, from a seeded hash rather than
`Math.random()`, so a number never changes between two visits to the same screen:

- the full curriculum tree for ICSE/CBSE × Grade 10/12, with real chapter and
  sub-topic names, and both dotted keys derived by `@cwy/config`;
- a question bank of two questions per sub-topic, with hints, worked examples and
  common errors;
- past board papers, mini tests and teacher-set class papers;
- a school: 28 students, six staff, three classrooms with per-subject teacher
  scope, plus three other tenants on the platform console.

Report and analytics numbers are derived from one function — `binFor(student,
question)` — so a student's marks, bins, topic report and the teacher's class
matrix all agree with each other.

## The one report

**Two surfaces show a result, and both show the same sheet.** `/reports/:spId`
is where a finished paper lands — an exam submitted through the submit flow, an
assigned class paper, a mini test, a diagnostic. `/progress` is where a student
goes back to one. In `apps/web` those are a five-tab report and a dashboard of
charts; here they are one **mastery sheet**, rendered by one component
([src/components/MasterySheet.tsx](src/components/MasterySheet.tsx)), because a
second copy of a fifteen-column grid is exactly the duplicate that drifts.

Neither the tabbed report nor the progress charts are reachable — they are not
even in the bundle, since nothing imports them any more.

The sheet is the paper hand-out it is named after: a name strip (student,
grade/section, subject, paper), the five mastery bands as a fixed left rail, one
row per question across fifteen columns — Question · MM · MO · Time · Topic ·
Sub-topic · Descriptor · Practise papers · Videos · Hints · Theory · Task cards ·
Bucket · Common error analysis · AI tutor — then the totals: Average, Speed up,
Tips, Theory, Scaffold, AI, and **Marks waiting for you**. The tabs did not
disappear; they became columns. A row (or its AI tutor button) opens a drawer
with the question itself.

All five bands are drawn whether or not anything landed in them, because the
rail is the reading order and a missing Pink band would change what the sheet
says. Below 640px the same bands hold, one card per question.

Every figure is built by `buildMasterySheet()` in
[src/mock/masterySheet.ts](src/mock/masterySheet.ts) and derived, never rolled:
marks and bins come from `binFor()` like everything else in the mock world, and
the support counts come from the attempt ladder the bin already encodes — Blue
means two attempts, so it spent exactly one hint. That is what keeps the sheet,
the dashboard and the teacher's matrix telling the same story.

**Progress is a sheet browser.** Its cards are the papers the student has sat,
newest first, each carrying its percentage and its five-band ramp — so the run of
cards left to right is the shape the old line chart drew, except every point on
it opens. Picking one renders that paper's sheet underneath. The list comes from
`listMasterySheets()` in the same module, and a test asserts each card's figures
match the sheet it opens, because a picker that disagrees with the page below it
is the first thing a viewer notices.

The four `/reports/:spId/*` endpoints the tabs used still answer, and so does
`/students/:id/progress-dashboard`, because other screens (the dashboard's
analytics card, the teacher's views) read them.

## The teacher's two action plans

A teacher reads the same paper twice, and neither reading is the student's sheet.
**Analytics is those two readings and a toggle**, rendered by
[ClassActionPlan.tsx](src/components/ClassActionPlan.tsx) and
[StudentActionPlan.tsx](src/components/StudentActionPlan.tsx) over a shared kit
([ActionPlanKit.tsx](src/components/ActionPlanKit.tsx)) that the mastery sheet
now reads from too — the frame, the name strip, the five-band ramp, the topic
ranking, the tick box and the legend are defined once.

Both are the sheets the schools already print — `Teacher Report` and `Student
Action Plan` — re-cut to CWY's five bands. The originals carry three colours and
a percentage cut-off; the four distribution columns they spend on
90-100 / 60-90 / 0-60 / QNA become Green · Purple · Blue · Orange · Pink plus the
QNA the original was right to keep, because a band says how a mark was earned
and a percentage cannot: 100% on the second attempt is Blue, and the printed
report files it beside a first-attempt solve.

**Whole class** — one paper, cut by topic rather than by question order, topics
ranked strongest first with the weakest lifted back to the top by a "Start here"
strip. Each row carries the class average, the band the middle of the class sits
in, the five band counts, QNA, **the names the re-teach is for**, and the
instruction that band implies. Named and not counted on purpose: "8 students"
sends a teacher back to the matrix to find out which eight. Past half the class
the list stops being the point and the row says _re-teach the whole class_ —
which is the original's ORANGE legend, made explicit.

**One student** — the copy that goes home after a PTM. Not the mastery sheet with
a different border: that one is the child's own and is sorted by BAND, so they
read the Green rows they own first. This one is sorted by TOPIC, because the
conversation over it is "these two topics, this fortnight" — and it carries the
one column a student surface never shows, what the rest of the class did on the
same question. CWY is Compete With Yourself; on a teacher's sheet that column is
the difference between "he lost four marks here" and "he lost four marks here and
so did everyone else", which changes whose work it is.

Every figure comes from `binFor()`, like everything else in the mock world, so
the three surfaces agree by construction: **a class average is the sum of the
student sheets under it**, and
[actionPlans.test.ts](src/mock/actionPlans.test.ts) asserts exactly that — it
builds all twenty student plans and checks they add up to the class plan, and
that each row matches the mastery sheet the student is holding.

The five bands each carry one instruction, because the legend is the only reason
the colours are on the page: Green maintain · Purple drill for speed · Blue peer
support · Orange demonstrate · Pink re-teach. The two the printed report does not
have are not invented — Purple is "right, but slow", whose fix is a timed drill
and not a re-teach, and Pink is the band that never started.

Roll 07 is deliberately mid-paper, so every teacher surface has an "in progress"
row to draw. That rule lives in `answeredQuestion()` in `src/mock/data.ts` rather
than inline in the first screen that needed it, because the student matrix, the
class plan and that child's own plan all have to agree about which questions were
never reached.

## What is deliberately simplified

- **Grading is synchronous.** The real API answers `{ pending, jobId }` for a
  typed or scanned answer and finishes over SSE; here the attempt is graded in
  the response. The attempt ladder itself is real — 1 → 2 → 3 unlocks hints, then
  re-teach content, then lands in a bin.
- **Uploads go nowhere.** The presign hands back a `/__prototype-upload/…` URL
  that the dev server answers with a 200, so progress bars really move.
- **Writes mostly do not persist.** Starting a paper, answering, and editing a
  custom paper's items hold state for the life of the tab; a reload resets them.
- **The tick boxes on an action plan are inert.** The printed report ends every
  row with a circle a teacher fills in once the re-teach has happened, and a
  sheet worked through on a desk needs somewhere to record that — but making them
  real checkboxes would promise the state is stored, and it is not.

## Deploying it

It is a static bundle — there is no server process and no start command. The
[Dockerfile](Dockerfile) builds it and serves it with nginx on port **8080**.

The build context is the **repo root**, and `apps/web` must be in the image with
its dependencies installed: the pages are imported from `../web/src`, and the
bare imports inside those files resolve from `apps/web/node_modules`. Pointing a
platform's "base directory" at `apps/prototype` will not build.

On Coolify: build pack **Dockerfile**, base directory `/`, Dockerfile location
`/apps/prototype/Dockerfile`, port `8080`. No build or start command, and no
environment variables.
