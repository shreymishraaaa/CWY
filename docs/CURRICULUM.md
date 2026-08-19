# Curriculum taxonomy

How boards, syllabus structure and papers are named, stored, migrated and kept in
sync across environments.

**Status: partly built, and NOT in the shape below.** Read this as the
reasoning, not the schema.

What shipped: `AcademicYear → Subject → Unit → Topic(chapter) → SubTopic` as
separate tables, each node carrying a dotted `key` (year-specific, the upsert
target) and `conceptKey` (year-independent, what content is tagged with).
Versioning is by academic year, and cloning a year carries the question bank
forward because content is tagged by concept rather than by row. See AGENTS.md
and `packages/db/src/curriculum.ts`.

What did NOT ship, and is still the open design here: the single
`CurriculumNode` table with a semantic `kind`, attach-at-any-depth, the paper
blueprint model, and the YAML loader with a CI drift check. The five-level `kind`
enum below also differs from what was built — there is no separate TOPIC level
between chapter and subtopic.

## Two models, not one tree

| Model | Scope | Nature |
|---|---|---|
| **Content** | one tree per board·year·subject | the syllabus outline — reference data, shared |
| **Paper blueprint** | one per paper | sections, marks, choice rules — *references* content nodes |

A paper is not a second copy of the curriculum. Its sections name themselves
("Section A", "attempt any 4 of 7"), differ between two papers of the same board,
and exist to describe an exam. Modelling it as a mirror of the content tree fights
you immediately.

## Content: one table, semantic levels

```
SUBJECT → UNIT → CHAPTER → TOPIC → SUBTOPIC
```

Every level except SUBJECT is optional. `kind` is **semantic, not positional** — a
`CHAPTER` means the same thing on every board, so `WHERE kind = 'CHAPTER'` is a
query you can actually write. Numbered levels (`level_3`) would make that
impossible, because one board's level 3 is another's chapter and a third's topic.

```prisma
model CurriculumNode {
  id        String   @id            // dotted path, derived — never hand-typed
  versionId String
  parentId  String?
  kind      NodeKind                // SUBJECT | UNIT | CHAPTER | TOPIC | SUBTOPIC
  slug      String                  // last path segment
  name      String                  // display only; safe to change
  order     Int      @default(0)
  depth     Int
  path      String[]                // ancestor ids, root-first

  weightage   Int?                  // CBSE unit marks
  choiceGroup String?               // ISC Section B / C share one group
  choicePick  Int?                  // 1 = student picks one of the group

  source     NodeSource @default(SEED)   // SEED | TEACHER
  schoolId   String?                     // set iff source = TEACHER
  supersedes String?                     // same node in the prior year
  archivedAt DateTime?

  parent    CurriculumNode?  @relation("tree", fields: [parentId], references: [id], onDelete: Restrict)
  children  CurriculumNode[] @relation("tree")
  questions Question[]

  @@unique([parentId, slug])
  @@index([versionId, kind])
  @@index([path])
}
```

Ids are the dotted path, composed by the loader:

```
cbse.2025.mathematics.10.quadratic-equations.nature-of-roots
```

**Slug-derived, never positional.** Inserting a chapter changes `order` and
nothing else. The current `sub_cbse_ten_mathematics_3_1` scheme silently repoints
questions when a chapter is inserted; this is the defect that motivates the whole
design.

`path[]` holds every ancestor id, so "everything under Algebra" is one indexed
query rather than a recursive join:

```sql
SELECT * FROM curriculum_node WHERE path @> ARRAY['cbse.2025.mathematics.10.algebra'];
```

## Three rules that make missing levels a non-event

**1. Depth is not fixed.** The check constraint is *"child's kind is strictly
deeper in the canonical order than its parent's"* — not *"exactly one below."* A
state board with only chapters is `SUBJECT → CHAPTER`, fully valid. **Never
generate filler nodes**; a synthetic "General" subtopic is a lie that pollutes
every report.

**2. Questions attach at any node.** `Question.nodeId` may point at a subject, a
unit, a chapter or a leaf. Requiring leaf attachment forces fake levels. A PYQ is
authentically "Quadratic Equations" — pinning it to a topic is invented precision.

**3. Reports roll up, never down.** `path[]` makes a chapter-level question count
in its unit and subject totals automatically. Paper selection is "this node plus
all descendants" — one query, identical whether the teacher picked a subject or a
leaf. A question attached above the report depth is reported at its own level and
marked unclassified for finer breakdowns; it is **never** distributed down to
children by guesswork.

## Per-version labels

Labels live on the version, because boards rename between years.

```yaml
version: icse.2025
labels: { UNIT: Section, CHAPTER: Chapter }
uses:   [SUBJECT, UNIT, CHAPTER]
report_depth: CHAPTER
```

`uses` drives the picker — an ICSE teacher sees Subject → Section → Chapter and
stops. `report_depth` is declared, not inferred, so two report surfaces cannot
disagree about what a student's mastery is measured on.

What the boards actually look like:

| Board | Structure | Notes |
|---|---|---|
| CBSE | Subject → Unit → Chapter | units carry marks weightage |
| ICSE X | Subject → Section → Chapter | "Section" = unit; Algebra, Geometry, … |
| ISC XII | Subject → Section → Chapter | Section A compulsory, B **or** C — `choiceGroup` |
| State | Subject → Chapter | no intermediate level; omit it |

ISC's Paper I / Paper II (theory vs practical) is a separate axis, carried as a
`paperRef` attribute rather than a tree level.

## Authoring format

One YAML file per board·year·subject, under `curriculum/{board}/{year}/`:

```yaml
board: CBSE
year: 2025
grade: TEN
subject: { slug: mathematics, name: Mathematics }

chapters:
  - slug: quadratic-equations
    name: Quadratic Equations
    topics:
      - slug: nature-of-roots
        name: Nature of Roots
        subtopics:
          - { slug: discriminant-sign, name: Sign of the Discriminant }
      - { slug: quadratic-formula, name: Quadratic Formula }
```

Order is implicit in file position; the loader assigns `order`. Depth is optional
per branch. **Ids are never written by hand** — the loader composes them from the
path, so a typo is impossible.

Question banks reference the full path, so a bad reference is a loader error at CI
time rather than a question silently landing under the wrong chapter:

```yaml
- node: cbse.2025.mathematics.10.quadratic-equations.nature-of-roots
  type: MCQ
  prompt: "For what value of $k$ does $x^2 + kx + 4 = 0$ have equal roots?"
```

## Loading and environments

Curriculum is **reference data**: authored in git, deployed by an idempotent
loader. The database holds it so foreign keys can enforce integrity; git holds the
truth so environments cannot drift.

- The loader hashes each version and records it in `curriculum_release`.
- CI runs the loader against a scratch database and fails if the tree does not
  match the committed snapshot. **This is the drift detector.**
- Local, staging and production run the same loader over the same git-tagged
  files. Same input, same rows.
- Curriculum is **never** hand-edited in a production console. The database is a
  projection.
- The loader **refuses** to delete a node that has questions attached unless the
  change declares `supersedes` or passes `--allow-orphan`. Deletion is soft
  (`archivedAt`); `Question.nodeId` is `onDelete: Restrict`, never `Cascade`.

The only legitimate per-environment difference is which release is active — one
row.

## Versions and syllabus revisions

```prisma
model CurriculumVersion {
  id            String  @id        // 'cbse.2025'
  board         Board
  year          Int
  status        VersionStatus      // draft | active | archived
  effectiveFrom DateTime
  contentHash   String
}
```

A new year is **additive** — `cbse.2026` is loaded alongside; 2025 rows are never
mutated. When a board merges two chapters, the new node names its ancestor:

```
id:         cbse.2026.mathematics.10.probability-and-statistics
supersedes: cbse.2025.mathematics.10.statistics
```

Multi-year reports walk that chain and treat them as one concept. Every attempt
stores the `versionId` it was taken under, so a two-year progress report is honest
about which syllabus the student actually sat.

## Teacher-created nodes

Teacher content lives in the same tree with `source: TEACHER` and a `schoolId`,
parented under a real chapter. Reports roll up over it for free, and the loader
knows to leave it alone. This must be a **column**, not an id-prefix convention —
today `top_…` versus a bare cuid is the only signal, which is not something the
loader can safely reconcile against.

## Paper blueprints

```yaml
paper: icse-2019-maths-10
sections:
  - label: Section A
    marks_each: 1
    rule: all
    slots: [{ q: 1, node: …algebra.quadratic-equations }, …]
  - label: Section B
    rule: { attempt: 4, of: 7 }
```

Sections are data on the paper, not curriculum nodes. Slots reference content
nodes at whatever depth the question genuinely belongs to.

## Migration path

Assessment history is insulated: `Attempt`, `QuestionResult`, `TaskCard` and
`PracticeResult` all key on `questionId`, never on a curriculum node. Question ids
do not change — only their foreign key target does. Bins and SM-2 schedules
survive untouched.

`Topic` **is** the chapter and `SubTopic` sits under it. The compiler will not
catch a misreading: `ConfidenceBand.topicId` means *chapter*.

**Pass 1 — done, differently.** Positional ids are gone: every node is upserted
on its dotted `key`, built once by `curriculumKey()` in `@cwy/config` and written
once by `syncCurriculum()` in `@cwy/db`. That killed the reorder hazard — the one
that silently corrupts data — because inserting a chapter no longer shifts what
every question after it is attached to. Versioning arrived early, as
`AcademicYear`, rather than waiting for a second syllabus year. The loader is
still `prisma/curriculum.ts` in TypeScript, not YAML, and there is no CI drift
check.

**Pass 2 — still open.** Unify into `CurriculumNode` with a semantic `kind` and
attach-at-any-depth. What would force it: a board whose syllabus is deeper or
shallower than four levels, or paper blueprints landing.

Watch for these during either pass:

- `DailyStudyPlan.items` and `WeeklySheet.items` are `Json[]` holding `topicId` /
  `subtopicId`. Untyped, no foreign key, no compiler help — they will carry
  dangling ids and fail at render time in a cron-generated artifact. **Find these
  first.**
- The one-time remap from positional ids to slugs keys on current name pairs, so
  it must run **before** any curriculum reordering. After a reorder the mapping is
  unrecoverable.
