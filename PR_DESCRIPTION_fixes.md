## Fixes: ten branches in one, with two reversals

**Branch:** `fixes` → `dev`

This PR merges ten feature and fix branches into `dev` together, then makes two reversals:
- **Teacher removal** (branch 2) is merged and then reverted, so it does not reach `dev`.
- **Changing the academic year (session)**, already in `dev`, is removed from both admin consoles.

It replaces the individual PRs for these ten branches. If any are open, close them instead of merging.

> **Database:** no migrations and no schema changes. See [Schema](#schema).
>
> **Deploy:** one new *optional* env var, `YOUTUBE_API_KEY`. See [Deploy notes](#deploy-notes).

---

## Branch changes

### 1. `feat/school-console-books-page`: Books page in the school console
- New **Books** entry in the school console sidebar, also under **Schools → Manage** for CWY support: pick a class, choose a PDF, add it.
- It reuses `ClassBooksPanel` and the existing `/tenant-admin` book routes unchanged, so the presign, the `books/{classroomId}/…` key check and the audit trail are the same as on the classroom card.
- Web only. No API or schema changes.

### 2. `fix/remove-teacher-from-school`: remove a teacher ⛔ *reverted in this PR*
- The branch added `DELETE /tenant-admin/staff/:membershipId`, `DELETE /platform/staff/:userId`, a shared `removeStaffMember()` and **Remove** buttons on both Staff pages.
- It's merged here only to keep the history complete, and then reverted. See [Reversal A](#a-teacher-removal-reverted).

### 3. `feat/bulk-teacher-csv-import`: import staff from a CSV
- **Import a CSV** on the Staff page. Columns: Name, Email, plus optional Role, Class code, Subjects (separated by `;`) and Class teacher (Yes/No).
- A teacher with several classes repeats their email on several rows.
- New `POST /tenant-admin/staff/import`:
  - groups rows by email and adds each person once through the same `createStaff` as the single form, so existing-account linking, the CWY-added protection and teacher-scope normalisation all apply;
  - resolves class codes in the school's current year;
  - reports errors per row, so the rest of the file still imports;
  - is safe to re-run: no password changes, classes merge.
- Temporary passwords are shown once and can be downloaded as a CSV.
- The CSV tokenizer (`readDelimited`) and `downloadCsv` are now shared with the student import.

### 4. `feat/csv-import-templates`: sample file and column guide
- The student and staff import cards open with **How to fill the file**: the steps, a **Download sample file** button, and a table of every column (required or not, example, notes).
- Samples are built from the school's own class codes and subjects, so they import cleanly as they are.
- The column notes are defined once (`ROSTER_COLUMN_GUIDE` / `STAFF_COLUMN_GUIDE`). Tests check that each sample parses cleanly and that each guide covers every column.
- Stacked on branch 3.

### 5. `fix/teacher-paper-explanation-refresh`: uploaded papers include explanations
- The PDF solve never asked for an explanation, so every **Explanation** stayed blank until the teacher pressed Generate on each question.
- The solve now returns one per question, in the TEAM editor's format: one line naming the idea, then up to four steps.
- It's in the schema's required keys, carried through `normalizePaperItem`, and screened by the Layer-2 guardrail. No fingerprinted prompt text changed, and a parity test asserts the prompt asks for it.
- `PAPER_MAX_OUTPUT_TOKENS` goes 16k → 32k, so long papers aren't cut off.
- An earlier cached solve without explanations is not reused, so that PDF is solved again once.

### 6. `feat/in-app-youtube-videos`: videos play inside the app
- Every "watch a video" (exam hint ladder, task card, practice, Learn) opens an in-app player (`youtube-nocookie`) with **3–5 real videos** to pick from, instead of opening a YouTube search tab.
- New `GET /videos/search`, backed by a YouTube Data API adapter in `@cwy/utilities`:
  - SafeSearch strict, embeddable videos only;
  - 8 s timeout, no retries, quota errors return an empty list;
  - 7-day Redis cache per query.
- Without `YOUTUBE_API_KEY`, the dialog says videos aren't available.

### 7. `fix/assigned-paper-notifications`: students hear about assigned papers
- **Today** leads with **New paper from your teacher**: subject, size, time and a **Start** button.
- The **bell** counts and lists new papers along with due cards.
- "New" means not started, so nothing is stored and starting the paper clears the notice.
- One shared hook re-checks every minute while the tab is visible.
- Web only.

### 8. `fix/pink-card-ai-tutor-503`: the tutor no longer fails with a raw 503
- The tutors still call OpenAI first. They fall back to **Gemini**, with the same prompts, schema and both guardrail layers, only when OpenAI is unconfigured or out of credit. Other failures aren't retried.
- Both tutor panels use the shared `apiErrorMessage()`, so students see the server's message instead of "status code 503".
- New tests cover both fallback causes, guardrails on Gemini replies, no fallback on other errors, and neither provider being configured.

### 9. `fix/task-card-shows-question`: show the question on an opened card
- The back of a task card shows its question above every tab, clamped to four lines with **Read more**.
- "Your answer" on an MCQ shows the chosen option (`B. 4`) instead of its index (`1`).

### 10. `fix/card-move-to-green-freeze`: Cards board no longer freezes
- A correct reattempt moved an open Pink card's tile to the Green column while the card was still open.
- The tile and the open card share a framer-motion `layoutId`, so the open card was projected into the column and the backdrop kept catching every click.
- Fix: the tile stays in its column until the card is closed, then moves. A card leaving Pink also falls back from the AI Tutor tab it no longer has.

---

## Reversals

### A. Teacher removal reverted
Commit `29f342b` reverts the merge of branch 2. These no longer exist:
- `DELETE /tenant-admin/staff/:membershipId`
- `DELETE /platform/staff/:userId`
- `removeStaffMember()`
- the **Remove** buttons on both Staff pages
- the `STAFF_REMOVED` audit label

Staff can still be **suspended** and **restored**, as before. Branch 2 had no schema change, so there's nothing to undo in the database.

### B. Changing the academic year (session) taken out of both consoles
In commit `b1d17dd`:

| Console | Removed | Kept |
|---|---|---|
| **Platform → Curriculum** | **Open next year** (clones the tree) and **Make current for new schools**: `POST /curriculum/years`, `POST /curriculum/years/:yearId/activate`, `cloneCurriculumYear()` | `GET /curriculum/years`: years already in the database can still be browsed |
| **School console → Academic year** (also under Schools → Manage) | **Start next year**: the page and its menu entries, `GET /tenant-admin/academic-year`, `POST /tenant-admin/academic-year/start`, `startAcademicYear()` / `academicYearStatus()` (`packages/core/src/tenancy/rollover.ts` and its 11 tests), `carryOfferingsForward()`, `isLaterYear()` | Archived classes stay read-only (writes answer 409). The teacher's year switcher still reads earlier years. |

Also updated:
- contracts: `createAcademicYearBody`, `startAcademicYearBody` and the rollover DTOs are removed;
- the prototype's mock handlers;
- `AGENTS.md`, `docs/ARCHITECTURE.md` and `docs/PLATFORM_FLOW.md`.

A school now stays on the year it was created in.

---

## Schema
**No migration in this PR.**
- None of the ten branches changes the schema, including branch 2.
- For the academic year, the only related column is `Tenant.currentAcademicYearId`. It **stays**:
  - every tenant-scoped "this year" read uses it, through `academicYearOfTenant()` in 14 files;
  - it shipped in the same migration as class books, school boards and `provisionedByPlatform`;
  - dropping it would break those reads and need a destructive migration, against the expand/contract rule.
- The other columns the rollover wrote (`Classroom.archivedAt`, `ClassroomEnrollment.leftAt`, `AcademicYear.isActive`) predate it and are still read elsewhere.

## Deploy notes
- **`YOUTUBE_API_KEY`** (optional, branch 6): a Google Cloud key with YouTube Data API v3 enabled. A search costs 100 of the default 10,000 daily units, so about 100 *uncached* searches a day; the 7-day cache absorbs repeats.
- **AI tutor** (branch 8): the 503s on the affected server mean OpenAI has no key or no credit there. With `GEMINI_API_KEY` set, the tutor now keeps working on Gemini. Set or top up the OpenAI key to run the tutors on OpenAI.
- **Paper solve** (branch 5) produces more output tokens per paper than before.

## Testing
On `fixes` as merged:
- **Typecheck:** all 8 packages, 0 errors.
- **Tests:** 479 pass: config 69, utilities 30, core 343, db 12, api 9, web 16.
- **Lint and Prettier:** clean on changed files.
- **Live API**, against a local stack:
  - all six removed routes answer **404**: open year, activate year, school year status, start year, and both staff deletes;
  - curriculum years, staff, classrooms and curriculum selection still answer **200**;
  - `/videos/search` answers `configured: false` without a key.
- **Live UI**, with screenshots:
  - Curriculum has no Open next year button.
  - The school console tabs are Curriculum · Staff · Classes · Students · **Books** · Activity log, with no Academic year.
  - Staff shows **Import a CSV** and no Remove.
  - `/admin/schools/:slug/academic-year` shows *Page not found*.
  - The student's Today page shows the new-paper banner, and the bell shows a count.
  - The teacher console loads.
- **Exercised end to end earlier**, on their own branches: 3 (staff CSV import) and 7 (assigned-paper notices).

**Not covered:**
- **5, 6 and 8 have not run against the live AI or YouTube services.** No keys are configured locally; unit tests cover the logic.
- **10 was not reproduced.** The cause comes from reading the code.

## Reviewer checklist
- [ ] School admin → Books → upload a PDF to a class
- [ ] Staff → Import a CSV with one teacher on two rows → one person, two classes, one password
- [ ] Students and Staff import cards → Download sample file → re-import it unchanged
- [ ] Uploaded PDF paper → every question's Explanation is filled in (needs `GEMINI_API_KEY`)
- [ ] Exam / task card → Watch → in-app player with several videos (needs `YOUTUBE_API_KEY`)
- [ ] Student Today shows a new paper from the teacher; Start clears it
- [ ] Pink card → AI Tutor answers, or shows a readable message
- [ ] Task card → Open card shows the question; a correct Pink → Green reattempt doesn't freeze the board
- [ ] No **Remove** on Staff (school or platform); Suspend and Restore still work
- [ ] No **Academic year** page in the school console; no **Open next year** / **Make current** in Curriculum

🤖 Generated with [Claude Code](https://claude.com/claude-code)
