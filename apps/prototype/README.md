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

| Shadowed module         | Replaced by                                           |
| ----------------------- | ----------------------------------------------------- |
| `@/lib/api`             | `src/mock/api.ts` — an in-memory API, ~140ms latency  |
| `@/lib/authClient`      | `src/mock/authClient.ts` — a persona, not a session   |
| `@/lib/apiOrigin`       | the current origin                                    |
| `@/pages/LoginPage`     | `src/pages/PersonaLoginPage.tsx` — a "log in as" menu |
| `@/pages/ReportPage`    | `src/pages/MasterySheetReportPage.tsx` — see below    |
| `@/pages/ProgressDashboardPage` | `src/pages/ProgressSheetPage.tsx` — see below |
| `@/hooks/useExamEvents` | a no-op; the mock grades attempts inline              |

So a screen here cannot drift from the product — it **is** the product's screen
with a fake network underneath. The corollary: a change to `apps/web` that adds
an endpoint needs a handler added to `src/mock/handlers.ts`, or that screen shows
its own error state and logs `[prototype] no mock for GET /…` to the console.

## Signing in

`/login` (and the landing page's "Sign in") shows six personas, in two groups:

- **CWY · the platform's own workspace** — platform super admin, CWY teacher,
  CWY student. These live at the root domain.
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

## What is deliberately simplified

- **Grading is synchronous.** The real API answers `{ pending, jobId }` for a
  typed or scanned answer and finishes over SSE; here the attempt is graded in
  the response. The attempt ladder itself is real — 1 → 2 → 3 unlocks hints, then
  re-teach content, then lands in a bin.
- **Uploads go nowhere.** The presign hands back a `/__prototype-upload/…` URL
  that the dev server answers with a 200, so progress bars really move.
- **Writes mostly do not persist.** Starting a paper, answering, and editing a
  custom paper's items hold state for the life of the tab; a reload resets them.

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
