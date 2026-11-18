# CWY · The complete platform journey

> **Compete With Yourself**  
> Assess where you are. Understand what held you back. Practise what matters. See yourself improve.

**A visual walkthrough for prototype demos, school conversations and product review.**  
Based on the repository implementation reviewed on **16 October 2026**.

This guide follows the clickable prototype at `http://localhost:3100`. It also explains
the surrounding product flows, with prototype simulations identified in
[Prototype and live product](#10--prototype-and-live-product).

**View this file in a Markdown preview that supports Mermaid** to see the diagrams.
The tables and walkthrough remain readable without diagram rendering.

---

## The platform in one picture

```mermaid
flowchart TB
    CWY["CWY platform<br/>Curriculum · question bank · past papers"]
    SCHOOL["School setup<br/>Curriculum → staff → classrooms → students"]
    TEACHER["Teacher sets a paper<br/>Choose class, subject and questions"]
    STUDENT["Student attempts MCQs<br/>Up to three attempts with progressive support"]
    RESULT["Understand the result<br/>Five mastery bands · marks · time · learning needs"]
    SELF["Student takes action<br/>Learn · practise · review cards · ask for help"]
    CLASS["Teacher takes action<br/>Re-teach · peer support · targeted homework"]
    AGAIN["Assess again<br/>Compare with your own earlier performance"]

    CWY --> SCHOOL --> TEACHER --> STUDENT --> RESULT
    CWY -->|Past papers and self-directed tests| STUDENT
    RESULT --> SELF
    RESULT --> CLASS
    CLASS --> SELF
    SELF --> AGAIN --> RESULT

    classDef brand fill:#2E4A1C,color:#FFFFFF,stroke:#2E4A1C;
    classDef paper fill:#F7F6F2,color:#2C2C2A,stroke:#CFCDC4;
    classDef mint fill:#9FE1CB,color:#04342C,stroke:#0F6E56;
    class CWY,RESULT brand;
    class SCHOOL,TEACHER,STUDENT paper;
    class SELF,CLASS,AGAIN mint;
```

**The central promise:** every assessment should lead to a useful next action for the
student and a clear teaching decision for the teacher.

## Explore the flow

| Start here                                                                     | What it explains                                        |
| ------------------------------------------------------------------------------ | ------------------------------------------------------- |
| [1 · People and entrances](#1--people-and-entrances)                           | Who uses CWY and where each person lands                |
| [2 · Platform and school setup](#2--platform-and-school-setup)                 | How a school becomes ready to teach and assess          |
| [3 · The student journey](#3--the-student-journey)                             | Today, Learn, Practice, Tests & papers, Progress        |
| [4 · Inside an assessment](#4--inside-an-assessment)                           | Attempts, support, clocks and mastery colours           |
| [5 · From results to recovery](#5--from-results-to-recovery)                   | The mastery sheet and the improvement loop              |
| [6 · The teacher journey](#6--the-teacher-journey)                             | Paper creation, class analysis and individual attention |
| [7 · Homework and parent conversations](#7--homework-and-parent-conversations) | How an action plan reaches the child and family         |
| [8 · The academic year](#8--the-academic-year)                                 | Why a school stays on its year                          |
| [9 · A guided prototype demo](#9--a-guided-prototype-demo)                     | A practical sequence to present the platform            |
| [10 · Prototype and live product](#10--prototype-and-live-product)             | What is simulated, stored locally or connected          |

---

## 1 · People and entrances

CWY has its own workspace and separate school workspaces. A person's permissions come
from their account and workspace membership; opening a URL does not grant a role.

| Person                   | Their main responsibility                                                | Main destination  |
| ------------------------ | ------------------------------------------------------------------------ | ----------------- |
| **Platform super admin** | Manage schools, curriculum, platform staff and shared past papers        | Platform console  |
| **School admin**         | Prepare the school's curriculum, staff, classrooms and roster            | School console    |
| **Class teacher**        | Teach assigned subjects and follow every subject in their own class      | Teacher console   |
| **Subject teacher**      | Set papers and support students within their classroom and subject scope | Teacher console   |
| **School student**       | Complete assigned work, learn, practise and track improvement            | Student workspace |
| **CWY student**          | Use CWY directly through the first-party workspace                       | Student workspace |

```mermaid
flowchart LR
    OPEN["Open CWY"] --> MODE{"Prototype or live product?"}
    MODE -->|Prototype| PICK["Choose a persona<br/>or use the Prototype switcher"]
    MODE -->|Live student| STUDENT["Student entrance<br/>/login or /school/:slug"]
    MODE -->|Live staff| STAFF["Staff entrance<br/>/staff within the workspace"]
    PICK --> RESOLVE["Resolve workspace and account"]
    STUDENT --> RESOLVE
    STAFF --> RESOLVE
    RESOLVE --> DEST{"Account's permitted surface"}
    DEST --> A["Platform / school console"]
    DEST --> T["Teacher console"]
    DEST --> S["Student workspace"]
```

**In the prototype:** `/login` offers the platform operator and school personas.
The floating **Prototype** button switches between them. The school demo runs under
`/school/dps-rkp`. The CWY student remains defined in the mock account system but is
not offered in that persona menu.

**In the live product:** students use their school-issued ID at the school entrance;
staff use email at `/staff`. CWY's direct students can self-register. Verification,
temporary-password replacement, workspace selection and onboarding are applied where
needed. `/admin` and `/teacher` are console destinations.

## 2 · Platform and school setup

### CWY prepares the shared foundation

The platform operator maintains boards, grades, academic years, curriculum content and
shared papers. Boards and grades are configurable records; the boards and grades seen
in the demo are examples.

```mermaid
flowchart LR
    B["Board"] --> Y["Academic year"] --> G["Grade"]
    G --> S["Subject"] --> U["Unit"] --> T["Topic"] --> ST["Sub-topic"]
    ST -.-> Q["Question bank<br/>Questions and learning support"]
```

The UI says **Topic** and **Sub-topic**. Internally these correspond to `Chapter`
and `SubTopic`. Questions retain their concept identity across academic years, so
opening a new year's curriculum can reuse the bank.

### The school becomes ready in four steps

```mermaid
flowchart TB
    CREATE["CWY creates the school<br/>School identity · boards · first admin"]
    C["01 · Curriculum<br/>Review the offered syllabus and untick what the school skips"]
    S["02 · Staff<br/>Add the people who will teach and administer"]
    R["03 · Classrooms<br/>Board · grade · section<br/>Assign class teacher, subjects and teaching scope"]
    P["04 · Students<br/>Import name, class code, roll number and password"]
    READY["School ready<br/>Teachers can set papers; enrolled students can receive them"]
    CREATE --> C --> S --> R --> P --> READY

    classDef step fill:#F7F6F2,color:#2C2C2A,stroke:#CFCDC4;
    classDef ready fill:#EAF3DE,color:#27500A,stroke:#639922;
    class CREATE,C,S,R,P step;
    class READY ready;
```

| Step       | Decision being made                               | What it enables                                       |
| ---------- | ------------------------------------------------- | ----------------------------------------------------- |
| Curriculum | Which parts of CWY's syllabus this school follows | Student pickers and classroom subject selection       |
| Staff      | Who works in the school                           | People available for classroom assignments            |
| Classrooms | Who teaches what, in which room                   | Teaching permissions and the audience for a paper     |
| Students   | Which child belongs to which class                | School login IDs, assigned papers and student records |

CWY assigns a school's boards. The school chooses within its offered curriculum.
A student signs in with their admission number, which is also their first password;
they choose their own — at least 12 characters with a special character — at first
sign-in. Roll numbers are for class lists and reports, not for signing in. Class books can also be attached to classrooms for enrolled students.

The platform operator can open **Schools → Manage** to use the school's setup screens
through the audited support path. Platform status alone does not grant access to all
school assessment data.

## 3 · The student journey

The student workspace has five main destinations. **Today** gives the next action;
the other four provide the places to learn, work and look back.

```mermaid
flowchart TB
    HOME["Today<br/>Daily work, concept standing and assigned work"]
    HOME --> L["Learn<br/>Subjects · basics · doubts · class books"]
    HOME --> P["Practice<br/>Topics · weak areas · cards · weekly sheet"]
    HOME --> T["Tests & papers<br/>Past papers · assigned · diagnostic · Beat your best"]
    HOME --> R["Progress<br/>Subject trends · paper history · mastery sheets"]
    L --> P
    P --> T
    T --> R
    R -->|Choose the next thing to improve| HOME

    classDef home fill:#2E4A1C,color:#FFFFFF,stroke:#2E4A1C;
    classDef destination fill:#F7F6F2,color:#2C2C2A,stroke:#CFCDC4;
    class HOME home;
    class L,P,T,R destination;
```

| Destination                         | What the student does                                      | Where it leads                           |
| ----------------------------------- | ---------------------------------------------------------- | ---------------------------------------- |
| **Today**                           | Review the day's work, due reviews and teacher assignments | A manageable next task                   |
| **Learn → Subjects**                | Explore the offered subject, topic and sub-topic           | Concept learning and practice            |
| **Learn → Learn from the basics**   | Work through scaffolded understanding                      | Rebuild a weak foundation                |
| **Learn → Ask a doubt**             | Submit a doubt for help                                    | An explanation to work from              |
| **Learn → Class books**             | Open books shared with their classroom                     | School-selected reference material       |
| **Practice → Practice by topic**    | Work on a chosen concept                                   | Focused repetition                       |
| **Practice → Weak areas / Cards**   | Revisit questions and concepts needing attention           | Recovery and recall                      |
| **Practice → Weekly sheet**         | Follow the week's study work                               | Continued practice                       |
| **Tests & papers → Diagnostic**     | Establish or revisit a starting point                      | A picture of current concept strength    |
| **Tests & papers → Assigned**       | Take a paper set for their class; review sent homework     | Teacher-directed work                    |
| **Tests & papers → Past papers**    | Choose a published paper                                   | Exam-style assessment                    |
| **Tests & papers → Beat your best** | Retake a paper against their own earlier run               | Visible personal improvement             |
| **Progress**                        | Select a subject and an earlier paper                      | A trend and the sheet behind each result |

Class books are a school feature. The school's curriculum selection and academic year
determine the student's available syllabus.

## 4 · Inside an assessment

Each question can move through up to three attempts, and **each attempt is a
different question**: the paper's own first, then two similar ones — same topic,
sub-topic, type, difficulty and marks, different numbers or wording — so a student
cannot carry an answer over from memory. Help follows every attempt, right or wrong:
tips after the first, theory, examples and explanation after the second, scaffolding
after the third. The similar questions are written by AI while a teacher's paper is
read, and reviewed by the teacher before it is published. A question with none — a
seeded CWY paper, for now — asks the same question again. See
[docs/attempt-journey](./attempt-journey/README.md).

```mermaid
flowchart TB
    Q["Question 1 — the paper's question"] --> A1{"Attempt 1 correct?"}
    A1 -->|Yes| TIME{"Within the question's time budget?"}
    TIME -->|Yes| G["Green<br/>100% of the question's marks"]
    TIME -->|No| P["Purple<br/>100% of the question's marks"]
    A1 -->|"No — tips, then"| Q2["Question 2 — a similar question"]
    Q2 --> A2{"Attempt 2 correct?"}
    A2 -->|Yes| B["Blue<br/>50% of the question's marks"]
    A2 -->|"No — theory and explanation, then"| Q3["Question 3 — another similar question"]
    Q3 --> A3{"Attempt 3 correct?"}
    A3 -->|Yes| O["Orange<br/>25% of the question's marks"]
    A3 -->|No| K["Pink<br/>0% of the question's marks"]
    O -.-> SC["Scaffolding"]
    K -.-> SC
    Q -.->|Explicitly skip / end attempts| K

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

| Band          | What happened                                                 | What the result suggests                              |
| ------------- | ------------------------------------------------------------- | ----------------------------------------------------- |
| 🟢 **Green**  | Correct on attempt 1, within the question's time budget       | Maintain understanding                                |
| 🟣 **Purple** | Correct on attempt 1, beyond the question's time budget       | Practise speed and fluency                            |
| 🔵 **Blue**   | Correct on attempt 2 — a similar question — after the tips    | Practise independently; use peer support where useful |
| 🟠 **Orange** | Correct on attempt 3, after theory and explanation            | Demonstrate and reinforce the method                  |
| 🩷 **Pink**   | Still unsolved after the final attempt, or explicitly skipped | Re-teach and rebuild from basics                      |

**Example:** a four-mark question earns **4 / 4 / 2 / 1 / 0** marks for
Green / Purple / Blue / Orange / Pink respectively. Purple retains full marks while
making a speed issue visible.

**Exactly two clocks matter:** the paper's overall clock and the question's
Green/Purple clock. Help follows each attempt, from the question it showed. The answer
key is withheld from the student's initial question payload.

Questions that a student has not reached can appear separately as **QNA** in teacher
views. That is useful context when distinguishing incomplete work from an attempted
question the student could not solve.

## 5 · From results to recovery

### One paper becomes a mastery sheet

After submission, the prototype opens the student's **mastery sheet**. The same sheet
is available later through **Progress** and in the teacher's **One student** view,
within that teacher's permitted subjects.

| Part of the sheet                                | What it answers                                                |
| ------------------------------------------------ | -------------------------------------------------------------- |
| Student and paper identity                       | Whose result is this, for which assessment?                    |
| Five mastery bands                               | Which questions were independent, slow, supported or unsolved? |
| Question, maximum marks, marks obtained and time | What happened on each question?                                |
| Topic, Sub-topic and descriptor                  | Which concept needs attention?                                 |
| Practice, videos, hints, theory and task cards   | What resources can help?                                       |
| Common error analysis and AI tutor               | What went wrong, and where can the student seek help?          |
| Totals and **Marks waiting for you**             | Where is there room to improve?                                |

Opening a row reveals the question in a drawer. On smaller screens, the same bands
contain question cards. Progress combines a subject trend with selectable paper
cards, so each point in the student's history can be opened and understood.

### Every colour points to an action

```mermaid
flowchart LR
    SHEET["Read the mastery sheet"] --> SPEED["Purple<br/>Timed drills"]
    SHEET --> PRACTISE["Blue<br/>Practice and peer support"]
    SHEET --> DEMO["Orange<br/>Worked methods and reinforcement"]
    SHEET --> BASICS["Pink<br/>Re-teach, scaffold and tutor support"]
    SHEET --> KEEP["Green<br/>Maintain and review"]
    SPEED --> WORK["Do the work<br/>Learning resources · task cards · practice"]
    PRACTISE --> WORK
    DEMO --> WORK
    BASICS --> WORK
    KEEP --> WORK
    WORK --> TEST["Take another assessment<br/>or Beat your best"]
    TEST --> SHEET
```

Task cards keep questions available for later review. The live product schedules
reviews over time; the prototype demonstrates the card interactions. Pink-card tutor
access is tied to the student's own eligible question.

The student's progress view compares their own papers over time. Class-level
comparisons belong in the teacher's analysis.

## 6 · The teacher journey

### Create → review → publish

```mermaid
flowchart TB
    START["My papers → New paper<br/>Choose classroom, subject and title"]
    START --> MANUAL["Enter manually<br/>Write questions; add from the bank"]
    START --> UPLOAD["Upload a question paper<br/>Review extracted items"]
    START --> CONTENT["From your content<br/>Paste notes or choose files"]
    CONTENT --> CHOOSE["Choose the same, similar or new questions<br/>Tick the candidates to keep"]
    MANUAL --> EDIT["Review the paper<br/>MCQ options · answer key · marks · time · concept tags"]
    UPLOAD --> EDIT
    CHOOSE --> EDIT
    EDIT --> TEAM["Review TEAM support<br/>Tips · Explanations · Answer and marking standard · Mistakes"]
    TEAM --> SAVE["Save draft and check the paper"]
    SAVE --> PUB["Publish to the selected classroom"]
    PUB --> SIT["Enrolled student opens Assigned<br/>and attempts the paper"]
    SIT --> READ["Teacher opens Analytics"]
```

The prototype editor also offers question-paper and OMR print layouts. Printing an
OMR sheet does not establish an automated OMR scanning workflow.

**Teacher review is a real step:** check the questions, options, answers, marks,
concept tags and support before publishing. Extracted or generated content arrives
as a draft. Written items can exist in authoring data, but the published paper must
satisfy the current MCQ-only rule.

### Read the result at two levels

| View            | What the teacher sees                                                                                     | Decision it supports                                          |
| --------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **Whole class** | Topic performance, mastery distributions, QNA, named students needing help and suggested teaching actions | What needs attention in the next lesson, and for whom?        |
| **One student** | The child's subject trend, paper history and the same mastery sheet the child reads                       | What has changed for this child, and what should happen next? |

The whole-class view also supports homework preparation, peer-pair suggestions and
attention to students who repeatedly struggle. Clicking a student's name opens their
individual view. Plans can be printed.

**Scope follows the classroom:** a subject teacher reads their assigned subject scope;
a class teacher can follow every subject in their own class. These are different
relationships even though both people use the teacher console.

## 7 · Homework and parent conversations

### Turn analysis into work the child can actually receive

```mermaid
sequenceDiagram
    participant T as Teacher
    participant A as Class action plan
    participant H as Homework preview
    participant S as Student workspace
    T->>A: Open a paper and inspect learning needs
    T->>H: Prepare targeted homework
    H-->>T: Named lists, time estimates, notes and items held back
    T->>H: Remove items and edit the note
    T->>H: Send the reviewed work
    H->>S: Show homework on Today and Assigned
    S-->>T: Continue the learning and assessment cycle
```

The prototype groups homework by the learning need: speed drills, practice, video,
scaffold work or peer support. It aims for a manageable set with a default
30-minute budget, shows work held for later and flags students who need teaching
support first. The allocation can retain a first item that exceeds that budget.

Sending again replaces the same child's list for that paper. This demonstration
uses browser storage; its student-side delivery is a prototype extension.

### Bring evidence to a parent–teacher meeting

The **PTM report** brings together the child's paper history, pressure points and
overall mastery-band analysis. It helps the teacher explain:

1. What the child can already do independently.
2. Where time, hints or deeper support are still needed.
3. Which concepts deserve attention next.
4. How performance has moved across the child's assessments.

The report can be printed for the conversation. Its subject coverage follows the
teacher's scope. Parents participate through this teacher-led report; the prototype
persona menu does not offer a parent console.

## 8 · The academic year

A school runs the academic year it was created in. Neither the platform console nor
the school console can open a new year, make one current or move a school onto
it: those controls were taken out. The curriculum console can still show any year
already in the database, and teachers can still read an earlier year's classes,
papers and reports where one exists.

## 9 · A guided prototype demo

**Suggested presentation time: 15–20 minutes.** The main story is a teacher's paper
becoming a student's next improvement plan.

Start the prototype from the repository root:

```bash
pnpm prototype
```

Open `http://localhost:3100/login`, or use the port printed by Vite if 3100 is occupied.
Keep role switches in the same browser profile so locally stored papers and homework
remain available.

| Scene                              | Persona and screen                                        | What to demonstrate                                                                            | Message for the audience                               |
| ---------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| **1 · The foundation**             | Platform super admin → Schools, Curriculum                | School workspaces and the shared syllabus                                                      | CWY maintains the foundation schools build on          |
| **2 · A school ready to run**      | School admin → Curriculum → Staff → Classrooms → Students | Syllabus choices, teaching scope and enrolled children                                         | School setup reflects how teaching is organised        |
| **3 · Set the work**               | Subject teacher · Social Science → My papers → New paper  | Choose a Grade 10 classroom, Social Science and a paper title                                  | Every paper has a clear class and subject audience     |
| **4 · Prepare and publish**        | Same teacher → editor                                     | Add MCQs manually, from the bank or through the simulated PDF flow; inspect TEAM and publish   | Teachers review what students will receive             |
| **5 · Experience the ladder**      | School student → Tests & papers → Assigned                | Open that paper; answer one quickly, use a hint on another, and explore the final support tier | The result records both correctness and support needed |
| **6 · Read the result**            | School student → submit → mastery sheet                   | Open a question row; explain marks, time, concept and learning resources                       | A result points towards the next useful action         |
| **7 · Find the teaching priority** | Teacher → Analytics → Whole class                         | Open the same paper; inspect topics, named students and teaching actions                       | The teacher can decide what to teach next              |
| **8 · Follow one child**           | Teacher → One student / PTM report                        | Show the student's trend and sheet; use existing history for a richer example                  | Individual attention follows evidence over time        |
| **9 · Send the next step**         | Teacher → homework preview → Send                         | Review one child's items and note before sending                                               | Follow-up work is specific and manageable              |
| **10 · Close the loop**            | School student → Today / Assigned → Progress              | Find the homework; show earlier papers and Beat your best                                      | The student competes with their earlier self           |

**Rehearsal notes:** the Social Science PDF demo uses prepared pilot-assessment
questions; it does not read an arbitrary uploaded PDF. Manual entry and the bank
provide a predictable alternative. A newly published paper may have limited class
participation; use a pre-populated paper to show a full class analysis. The class
teacher persona is useful for demonstrating the wider view across subjects.

### Useful screen addresses

School URLs below use the demo school's prefix. Replace `:spId`, `:paperId` and
`:studentId` with IDs reached by clicking through the interface.

| Screen                              | Address                                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Persona picker                      | `/login`                                                                                             |
| Platform schools                    | `/admin/schools`                                                                                     |
| Platform curriculum / shared papers | `/admin/curriculum` · `/admin/papers`                                                                |
| Platform support for a school       | `/admin/schools/dps-rkp/curriculum`                                                                  |
| School setup                        | `/school/dps-rkp/admin/curriculum` · `staff` · `classrooms` · `students` under the same admin prefix |
| Teacher papers / authoring          | `/school/dps-rkp/teacher/papers` · `/school/dps-rkp/teacher/author`                                  |
| Paper editor                        | `/school/dps-rkp/teacher/papers/:paperId/edit`                                                       |
| Teacher analysis                    | `/school/dps-rkp/teacher/analytics?paperId=:paperId`                                                 |
| PTM report                          | `/school/dps-rkp/teacher/ptm/:studentId`                                                             |
| Student home                        | `/school/dps-rkp/today`                                                                              |
| Student learning / practice         | `/school/dps-rkp/learn` · `/school/dps-rkp/practice`                                                 |
| Assigned papers                     | `/school/dps-rkp/tests/assigned`                                                                     |
| Assessment / result                 | `/school/dps-rkp/exam/:spId` · `/school/dps-rkp/reports/:spId`                                       |
| Progress                            | `/school/dps-rkp/progress`                                                                           |

## 10 · Prototype and live product

Use this distinction when presenting the demo: it demonstrates product interaction,
while several operations use prepared data or browser storage.

| Area                          | Current prototype                                                                                                    | Live product flow                                                                            |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Screens                       | Mounts shared web screens, with selected prototype replacements                                                      | Web application backed by the API                                                            |
| Sign-in                       | Persona selection and a locally stored mock account                                                                  | Better Auth and fresh workspace authorization                                                |
| School data                   | Prepared demo school, roster and curriculum                                                                          | Database records created through the consoles                                                |
| Teacher papers                | Created, edited and published papers can survive role switches through localStorage                                  | Persisted records with classroom and tenant checks                                           |
| Other state                   | Some stores persist locally; other interactions reset on reload                                                      | Server persistence according to each workflow                                                |
| Grading                       | Mock MCQ attempts graded in the response                                                                             | Server assessment logic; background workers own outcome finalization                         |
| Paper uploads                 | Simulated extraction; prepared content for the Social Science pilot demo                                             | Direct S3 upload followed by Gemini extraction and teacher review                            |
| From your content             | Pasted text parsed locally; PDF/image candidates use topic-bank stand-ins                                            | A production reader requires backend AI integration                                          |
| TEAM and most AI-like actions | Prepared content or local generation                                                                                 | Server AI surfaces use bounded calls and guardrails                                          |
| Pink-card AI tutor            | Can call the real tutor through the Vite development server when configured; unavailable in a static-only deployment | Authenticated, scoped server tutor flow                                                      |
| Reports                       | Mastery sheets, shared student progress, class action plans and printable PTM reports                                | Prototype replacements should be assessed separately from the production screens they shadow |
| Homework delivery             | Sent lists stored locally and displayed through prototype handlers                                                   | Student-side delivery shown here still needs corresponding backend support                   |
| Class uploads                 | Local demo storage; ordinary upload URLs are simulated                                                               | Ownership-checked, presigned S3 transfer                                                     |
| Action-plan completion marks  | Visual markers; no saved completion tracking                                                                         | Requires an explicit persistence workflow if adopted                                         |

To start a rehearsal from the prepared dataset, use **Reset demo data** on the
prototype sign-in page. This clears locally stored prototype work after confirmation.

### Implementation references

The map above was checked against these entry points. Some older repository prose
describes earlier prototype behaviour; the current routes, aliases and components
are the reference for this walkthrough.

- [Shared application routes](../apps/web/src/App.tsx)
- [Prototype screen replacements and development tutor](../apps/prototype/vite.config.ts)
- [Demo personas](../apps/prototype/src/mock/personas.ts)
- [Prototype request handlers](../apps/prototype/src/mock/handlers.ts)
- [Assessment ladder and marks](../packages/core/src/binAssignment.ts)
- [Enabled paper question types](../packages/config/src/contracts/authoring.ts)
- [Student mastery sheet](../apps/prototype/src/components/MasterySheet.tsx)
- [Shared student progress view](../apps/prototype/src/components/StudentProgress.tsx)
- [Teacher analytics](../apps/prototype/src/pages/TeacherActionPlansPage.tsx)
- [Homework allocation and local delivery](../apps/prototype/src/mock/homework.ts)
- [Content ingestion simulation](../apps/prototype/src/mock/contentIngest.ts)
- [Project rules and tenancy model](../AGENTS.md)

---

> **The story to carry through the demo:**  
> A paper becomes a picture of understanding. That picture becomes focused work.
> The next paper shows what changed.
