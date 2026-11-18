# Database flow

What PostgreSQL holds, how the tables connect, and which tables each main journey
writes. Checked against `packages/db/prisma/schema.prisma` on 2026-11-18. **The schema
is the source of truth**: if a diagram here disagrees with it, the diagram is wrong.

The diagrams are Mermaid and render on GitHub. Rules and reasons live in
[AGENTS.md](../AGENTS.md), [ARCHITECTURE.md](./ARCHITECTURE.md),
[MULTI_TENANT_ARCHITECTURE.md](./MULTI_TENANT_ARCHITECTURE.md) and
[attempt-journey](./attempt-journey/README.md). This page shows the data.

**How to read the ER diagrams**

- Key fields only: primary keys, foreign keys, the unique keys that make writes safe to
  repeat, and a few columns that define the row. Not every column.
- `PK` primary key, `FK` foreign key, `UK` part of a unique key. Several `UK` fields with
  a "unique with …" note form **one** composite key.
- **Solid line**: a real foreign key. **Dashed line**: an id stored with no foreign key,
  so the database does not check it.
- Every `board` and `grade` column is a code with a foreign key to `CurriculumBoard` or
  `CurriculumGrade`. Those lines are drawn only in the curriculum diagram.
- Most rows owned by a workspace carry `tenantId`. Its line to `Tenant` is drawn only
  where it matters to the diagram.

**Naming.** The chapter level is the `Topic` model in the schema. The product shows it
as **Topic**, and `SubTopic` as **Sub-topic**. The API calls the level `CHAPTER`
(`TenantChapterOffering`, `/curriculum/chapters/:id/subtopics`), and AGENTS.md calls it
`Chapter`. The diagrams use the schema's names.

## 1. The domains at a glance

```mermaid
flowchart TB
    subgraph platform["Platform-wide · no tenant"]
        direction LR
        ID["Identity<br/>User · Session · Account"]
        CUR["Curriculum tree<br/>CurriculumBoard · CurriculumGrade · AcademicYear<br/>Subject → Unit → Topic → SubTopic · TheoryNote"]
        BANK["Seeded content, GLOBAL<br/>Question · ScaffoldLevel · Paper"]
    end

    subgraph workspace["Per workspace · tenantId on every root row"]
        direction TB
        TEN["Membership<br/>Tenant · TenantMembership · StudentMembershipProfile<br/>StudentScopePeriod · TenantLoginIdentifier · TenantAuditLog"]
        SEL["The school's selection<br/>TenantBoard · TenantGradeOffering<br/>TenantChapterOffering · TenantSubTopicExclusion"]
        CLS["Classes<br/>Classroom · ClassroomTeacherScope<br/>ClassroomEnrollment · ClassBook"]
        AUTH["A teacher's paper, TENANT<br/>CustomPaper → Question + QuestionVariantGroup → Paper"]
        ASM["Assessment<br/>StudentPaper · Attempt · LadderRung · QuestionResult<br/>QuestionTiming · IntegrityEvent"]
        LOOP["Learning loop<br/>TaskCard · PracticeResult · ConfidenceBand · GardenState<br/>DailyStudyPlan · WeeklySheet · TopicCommonErrors"]
        OUT["Follow-up and messages<br/>Homework · Notification · QuestionReport · TeacherResourcePick"]
        JOB["Job<br/>status of each background job"]
    end

    subgraph outside["Outside PostgreSQL"]
        direction LR
        S3OBJ["S3<br/>PDFs, scans, class books<br/>the database keeps only the key"]
        REDIS["Redis<br/>BullMQ queues · SSE pub/sub · report cache"]
    end

    ID -->|"joins a workspace as"| TEN
    TEN --> SEL
    CUR -->|"a school selects from"| SEL
    SEL -->|"a class needs an offered board and grade"| CLS
    TEN -->|"staff teach, students enrol"| CLS
    CLS -->|"set for one class and subject"| AUTH
    CUR -->|"filed under a SubTopic"| AUTH
    BANK -->|"reaches every cohort on its board and grade"| ASM
    AUTH -->|"reaches the class it was set for"| ASM
    ASM -->|"a closed question becomes a TaskCard"| LOOP
    ASM --> OUT
    LOOP --> OUT
    AUTH -.-> JOB
    ASM -.-> JOB
    AUTH -.-> S3OBJ
    ASM -.-> S3OBJ
    JOB -.-> REDIS

    classDef global fill:#F7F6F2,color:#2C2C2A,stroke:#CFCDC4
    classDef tenant fill:#EAF3DE,color:#27500A,stroke:#639922
    classDef external fill:#FFFFFF,color:#2C2C2A,stroke:#CFCDC4,stroke-dasharray: 4 3
    class ID,CUR,BANK global
    class TEN,SEL,CLS,AUTH,ASM,LOOP,OUT,JOB tenant
    class S3OBJ,REDIS external
```

A person (`User`) is platform-wide. What they may do comes from a `TenantMembership` in
one workspace. The curriculum and seeded content belong to CWY and carry no tenant. A
school selects from that tree rather than owning any of it. Everything a school's
people create carries the school's `tenantId`.

## 2. Tenancy and identity

### 2.1 People and memberships

```mermaid
erDiagram
    User ||--o{ Session : "signs in with"
    User ||--o{ Account : "holds credential"
    User ||--o{ TenantMembership : "acts through"
    Tenant ||--o{ TenantMembership : "has members"
    Tenant ||--o{ TenantDomain : "custom hostname"
    TenantMembership ||--o| StudentMembershipProfile : "student profile"
    TenantMembership ||--o{ StudentScopePeriod : "board and grade history"
    Tenant ||--o{ TenantLoginIdentifier : "issues"
    User ||--o{ TenantLoginIdentifier : "signs in as"
    Tenant |o--o{ User : "resets the password of"
    Tenant |o--o{ TenantAuditLog : "records"
    User |o--o{ TenantAuditLog : "actor or target"
    AcademicYear |o--o{ Tenant : "current year of"

    User {
        String id PK
        String email UK "a synthetic .invalid address for a roster student"
        PlatformRole platformRole "USER unless a CWY operator"
        CredentialMode credentialMode "SELF_MANAGED or TENANT_MANAGED"
        String credentialManagerTenantId FK "the school that resets it"
        Boolean mustChangePassword
        Boolean isBootstrapAdmin "one row, reconciled from env"
    }
    Session {
        String id PK
        String token UK
        String userId FK
        String impersonatedBy
    }
    Account {
        String id PK
        String userId FK
        String providerId UK "unique with accountId"
        String accountId UK
        String password "hash"
    }
    Tenant {
        String id PK
        TenantType type "FIRST_PARTY, exactly one row, or SCHOOL"
        String slug UK "immutable"
        TenantStatus status
        SignupPolicy signupPolicy "CLOSED by default"
        String currentAcademicYearId FK "the school's own year"
    }
    TenantDomain {
        String id PK
        String tenantId FK
        String hostname UK
        DateTime verifiedAt "an unverified hostname never resolves"
    }
    TenantMembership {
        String id PK
        String tenantId FK, UK "unique with userId"
        String userId FK, UK
        MembershipRole role "SCHOOL_ADMIN, TEACHER, STUDENT, COUNSELLOR"
        MembershipStatus status "only ACTIVE authorises"
        Boolean provisionedByPlatform "CWY's account, the school cannot remove it"
    }
    StudentMembershipProfile {
        String id PK
        String membershipId FK, UK
        String tenantId "no FK"
        String board FK
        String grade FK
        String admissionNumber "unique per tenant when set"
        String rollNumber "not unique, Roll 1 sits in 10-A and 10-B"
    }
    StudentScopePeriod {
        String id PK
        String membershipId FK
        String tenantId FK
        String board FK
        String grade FK
        ScopeChangeReason reason "ONBOARDING, CORRECTION, PROGRESSION"
        DateTime endedAt "null on the one open period"
    }
    TenantLoginIdentifier {
        String id PK
        String tenantId FK, UK "unique with identifierNormalized"
        String identifierNormalized UK
        String userId FK
        LoginIdentifierType type
        Boolean active
    }
    TenantAuditLog {
        String id PK
        String tenantId FK "nullable"
        AuditAction action
        String actorUserId FK
        String targetUserId FK
        Json metadata "never secrets or answer keys"
    }
    AcademicYear {
        String id PK
        String slug UK
        Boolean isActive "exactly one row true"
    }
```

Better Auth owns `User`, `Session`, `Account` and `Verification` (not drawn: it has no
relations). A school-issued ID resolves through `TenantLoginIdentifier`, which is unique
per tenant, so ID 1234 can be a different student at two schools. Partial unique
indexes in the migrations add what the schema cannot express: one `FIRST_PARTY` tenant,
one bootstrap admin, one active `AcademicYear`, one open `StudentScopePeriod` per
membership, and an admission number unique per tenant when set. Roll numbers had the
same index until it was dropped: the sign-in ID is what must not repeat.

### 2.2 Classrooms and who teaches them

```mermaid
erDiagram
    Tenant ||--o{ Classroom : "runs"
    AcademicYear ||--o{ Classroom : "in year"
    TenantMembership |o--o{ Classroom : "class teacher of"
    Classroom ||--o{ ClassroomTeacherScope : "taught as"
    TenantMembership ||--o{ ClassroomTeacherScope : "teaches"
    Subject ||--o{ ClassroomTeacherScope : "subject"
    Unit |o--o{ ClassroomTeacherScope : "unit, or null for all of it"
    Classroom ||--o{ ClassroomEnrollment : "enrols"
    TenantMembership ||--o{ ClassroomEnrollment : "student in"
    Classroom ||--o{ ClassBook : "reads"
    TenantMembership |o--o{ ClassBook : "uploaded"

    Classroom {
        String id PK
        String tenantId FK, UK "unique with academicYearId and code"
        String academicYearId FK, UK
        String code UK "cbse-grade-10_a, what an import names"
        String board FK
        String grade FK
        String section "free text, optional"
        String classTeacherMembershipId FK "reads every subject in this room"
        DateTime archivedAt "set means read-only"
    }
    ClassroomTeacherScope {
        String id PK
        String tenantId FK
        String classroomId FK, UK "unique with membershipId, subjectId, unitId"
        String membershipId FK, UK
        String subjectId FK, UK
        String unitId FK, UK "null means the whole subject"
    }
    ClassroomEnrollment {
        String id PK
        String classroomId FK, UK "unique with membershipId"
        String membershipId FK, UK
        String tenantId "no FK"
        DateTime leftAt
    }
    ClassBook {
        String id PK
        String tenantId FK
        String classroomId FK
        String s3Key UK "under books/classroomId"
        String uploadedByMembershipId FK
        DateTime removedAt
    }
```

`ClassroomTeacherScope` is the only record of what a teacher teaches. Postgres treats a
null `unitId` as distinct from every other null, so the unique key constrains per-unit
rows only. Keeping one whole-subject row is the writer's job (`writeTeacherClasses`,
`replaceClassroomTeacherScope`).

## 3. Curriculum

### 3.1 The tree CWY owns

```mermaid
erDiagram
    AcademicYear ||--o{ Subject : "has"
    CurriculumBoard ||--o{ Subject : "board code"
    CurriculumGrade ||--o{ Subject : "grade code"
    Subject ||--o{ Unit : "has"
    Unit ||--o{ Topic : "has"
    Subject ||--o{ Topic : "subjectId, denormalised"
    Topic ||--o{ SubTopic : "has"
    Topic ||..o| TheoryNote : "same conceptKey"
    SubTopic ||..o| TheoryNote : "same conceptKey"

    CurriculumBoard {
        String code PK "CBSE, ICSE"
        String label
        Int sortOrder
    }
    CurriculumGrade {
        String code PK "TEN, TWELVE, G6 to G11, permanent once used"
        String label "Grade 9"
    }
    AcademicYear {
        String id PK
        String label UK "2026-27"
        String slug UK "the key segment"
        Boolean isActive "exactly one row true"
    }
    Subject {
        String id PK
        String academicYearId FK
        String board FK
        String grade FK
        String slug "unique per year, board and grade"
        String key UK "the upsert target, includes the year"
        String conceptKey "the same path without the year"
        ContentVisibility visibility "GLOBAL today"
    }
    Unit {
        String id PK
        String subjectId FK
        String key UK
        String conceptKey
    }
    Topic {
        String id PK "a chapter, shown as Topic"
        String unitId FK
        String subjectId FK
        String key UK
        String conceptKey
        Int order "earlier topics are prerequisites"
    }
    SubTopic {
        String id PK
        String topicId FK
        String key UK
        String conceptKey "what questions are tagged with"
    }
    TheoryNote {
        String id PK
        String conceptKey UK "a Topic's or a SubTopic's"
        TheoryNoteLevel level "CHAPTER or SUBTOPIC"
        Json content
    }
```

Each node has two keys, both built by `curriculumKey()` / `conceptKey()` and written by
`syncCurriculum()`. `key` includes the year, so a re-run seed converges on the same row.
`conceptKey` leaves the year out, so content tagged with it is read by any year's tree.
Every node also carries `visibility` and `ownerTenantId`, held in agreement by a CHECK
constraint. Today they are always `GLOBAL` and null.

### 3.2 What a school selects

```mermaid
erDiagram
    Tenant ||--o{ TenantBoard : "teaches"
    CurriculumBoard ||--o{ TenantBoard : "board"
    Tenant ||--o{ TenantGradeOffering : "offers"
    AcademicYear ||--o{ TenantGradeOffering : "in year"
    CurriculumBoard ||--o{ TenantGradeOffering : "board"
    CurriculumGrade ||--o{ TenantGradeOffering : "grade"
    Tenant ||--o{ TenantChapterOffering : "offers"
    Topic ||--o{ TenantChapterOffering : "offered as"
    Topic ||--o{ SubTopic : "has"
    Tenant ||--o{ TenantSubTopicExclusion : "skips"
    SubTopic ||--o{ TenantSubTopicExclusion : "skipped as"
    AcademicYear |o--o{ Tenant : "current year of"

    TenantBoard {
        String tenantId PK, FK
        String board PK, FK "written only by setTenantBoards"
    }
    TenantGradeOffering {
        String id PK
        String tenantId FK, UK "unique with academicYearId, board, grade"
        String academicYearId FK, UK
        String board FK, UK
        String grade FK, UK
    }
    TenantChapterOffering {
        String id PK
        String tenantId FK, UK "unique with topicId"
        String topicId FK, UK
    }
    TenantSubTopicExclusion {
        String id PK
        String tenantId FK, UK "unique with subtopicId"
        String subtopicId FK, UK
    }
```

Subjects and units are offered when any topic beneath them is, so they have no table.
Sub-topics follow their topic, minus the ones a school skips. That is why skips are an
exclusion list: a sub-topic CWY adds later reaches every school. The first-party
workspace sees the whole tree. Every student picker reads through `offered*Where()` in
`packages/db/src/offerings.ts`, which is also the only place the two "follow" moments
are written (`offerFullCurriculum`, `offerChapterToFollowers`).

## 4. Content

```mermaid
erDiagram
    SubTopic ||--o{ Question : "files"
    QuestionVariantGroup |o--o{ Question : "similar questions"
    Tenant |o--o{ Question : "owner when TENANT"
    Tenant |o--o{ QuestionVariantGroup : "owner when TENANT"
    SubTopic ||--o{ ScaffoldLevel : "levels 0 to 3"
    Subject ||--o{ Paper : "subject"
    Tenant |o--o{ Paper : "owner when TENANT"
    Classroom |o--o{ Paper : "set for"
    Paper }o..o{ Question : "questionIds array"
    Tenant ||--o{ CustomPaper : "stages"
    User ||--o{ CustomPaper : "teacher"
    Classroom |o--o{ CustomPaper : "for class"
    CustomPaper |o..o| Paper : "publishedPaperId"
    Tenant ||--o{ TeacherResourcePick : "school's pick"
    SubTopic ||--o{ TeacherResourcePick : "for"

    Question {
        String id PK
        String subtopicId FK "one year's row"
        String conceptKey "carries it into later years"
        String board FK
        String grade FK
        QuestionType type "MCQ, SHORT_DESC, MEDIUM_DESC, LONG_DESC"
        Float maxMarks
        Int allocatedSeconds "the Green or Purple clock"
        Int correctOptionIdx "answer key, never sent before an answer"
        String correctAnswer "answer key"
        ContentVisibility visibility "GLOBAL or TENANT"
        String ownerTenantId FK "set only when TENANT"
        String variantGroupId FK
    }
    QuestionVariantGroup {
        String id PK
        ContentVisibility visibility
        String ownerTenantId FK
        String createdBy "audit stamp"
    }
    ScaffoldLevel {
        String id PK
        String subtopicId FK, UK "unique with level, board, grade"
        Int level UK
        String board FK, UK
        String grade FK, UK
        StringList practiceQIds
    }
    Paper {
        String id PK
        String subjectId FK
        String board FK
        String grade FK
        StringList questionIds "the paper's questions, in order"
        PaperMode mode "EXAM, PRACTICE, MINI_TEST"
        String source "SEED or TEACHER_UPLOAD"
        ContentVisibility visibility
        String ownerTenantId FK
        String classroomId FK "the audience"
        Int examYear "past papers only"
        DateTime withdrawnAt "never deleted once sat"
    }
    CustomPaper {
        String id PK
        String tenantId FK
        String teacherId FK
        String classroomId FK
        String subjectId "no FK"
        String status "draft, processing, review, publishing, published, failed"
        String s3Key "the uploaded PDF"
        String contentHash "reuses an earlier solve"
        Json items "rows and their similar questions"
        String publishedPaperId "no FK, guards a double publish"
        Boolean isGlobal "a CWY past paper"
    }
    TeacherResourcePick {
        String id PK
        String tenantId FK, UK "unique with subtopicId, kind, url"
        String subtopicId FK, UK
        ResourcePickKind kind UK
        String url UK
    }
```

`GLOBAL` content (the seed, CWY's past papers) has no owner and reaches every workspace
on its board and grade. A teacher's published paper and its questions are `TENANT`,
owned by the school. A CHECK constraint on `Question`, `QuestionVariantGroup` and `Paper`
keeps `visibility` and `ownerTenantId` in agreement. `Paper.questionIds` holds only the
paper's own questions. Their similar questions are reached through
`Question.variantGroupId`.

## 5. Assessment

```mermaid
erDiagram
    Tenant ||--o{ StudentPaper : "owns the sitting"
    User ||--o{ StudentPaper : "sits"
    Paper ||--o{ StudentPaper : "sat as"
    StudentPaper ||--o{ Attempt : "tries"
    StudentPaper ||--o{ LadderRung : "opened tries"
    StudentPaper ||--o{ QuestionResult : "closed questions"
    StudentPaper ||..o{ QuestionTiming : "no FK"
    StudentPaper ||..o{ IntegrityEvent : "no FK"
    Question ||--o{ QuestionResult : "the paper's question"
    Question ||..o{ Attempt : "questionId, the paper's"
    Question ||..o{ Attempt : "servedQuestionId, what was shown"
    Question ||..o{ LadderRung : "servedQuestionId"
    User |o--o{ Attempt : "reviewed by"
    User ||--o{ PracticeResult : "student"
    StudentPaper ||..o{ PracticeResult : "sessionId, no FK"
    Tenant ||--o{ Job : "owns"
    StudentPaper |o..o{ Job : "studentPaperId, no FK"

    StudentPaper {
        String id PK
        String tenantId FK "the sitting's workspace"
        String studentId FK
        String paperId FK
        String status "in_progress or submitted"
        AttemptJourney journey "fixed when the sitting starts"
        DateTime submittedAt
    }
    Attempt {
        String id PK
        String studentPaperId FK, UK "unique with questionId, attemptIndex"
        String questionId UK "the paper's question, no FK"
        Int attemptIndex UK "1 to 3"
        String servedQuestionId "the question this answers, no FK"
        String submittedAnswer
        AnswerMethod answerMethod "OPTION, TYPED, SCAN, SKIPPED"
        Boolean isCorrect "null while pending or flagged"
        String reviewReason "set means a teacher must decide"
        Float scanConfidence
        BinColor teacherBin "the teacher's decision"
        String reviewedById FK
    }
    LadderRung {
        String studentPaperId PK, FK
        String questionId PK "the paper's question"
        Int attemptIndex PK "2 or 3"
        String servedQuestionId "a group member, first write wins"
    }
    QuestionResult {
        String id PK
        String studentPaperId FK, UK "unique with questionId"
        String questionId FK, UK
        BinColor finalBin
        Float earnedMarks
        Int attemptsUsed
        Boolean scaffoldActive
    }
    QuestionTiming {
        String studentPaperId PK
        String questionId PK
        DateTime lastEventAt "server-side time on the question"
    }
    IntegrityEvent {
        String id PK
        String studentPaperId
        String type "blur, paste, fullscreen_exit"
        DateTime at
    }
    PracticeResult {
        String id PK
        String tenantId FK
        String studentId FK
        String sessionId UK "a StudentPaper id, unique with questionId"
        String questionId UK "no FK"
        BinColor bin
        String source "practice, scaffold, task_reattempt"
    }
    Job {
        String id PK "the BullMQ job id"
        JobType type "AI_GRADE, ANSWER_REVIEW, REPORT_GENERATION, CUSTOM_PAPER_EXTRACT"
        JobState state
        String tenantId FK "checked against the root row"
        String studentPaperId "no FK"
        Json result
    }
```

`questionId` on an attempt, rung, result or card is always the **paper's** question.
`Attempt.servedQuestionId` is the question the answer actually answers: the paper's at
try 1, a member of its `QuestionVariantGroup` at tries 2 and 3. `Attempt`,
`LadderRung`, `QuestionResult`, `QuestionTiming` and `IntegrityEvent` carry no
`tenantId`. They are reached through `StudentPaper`, whose id is bound to one workspace.

## 6. Learning loop

```mermaid
erDiagram
    Tenant ||--o{ TaskCard : "one schedule per workspace"
    User ||--o{ TaskCard : "student"
    Question ||--o{ TaskCard : "the paper's question"
    User ||--o{ ConfidenceBand : "student"
    Topic ||..o{ ConfidenceBand : "topicId, no FK"
    User ||--o{ GardenState : "streak"
    User ||--o{ DailyStudyPlan : "one per IST day"
    User ||--o{ WeeklySheet : "one per ISO week"
    Tenant ||--o{ TopicCommonErrors : "pooled per school"
    Topic ||..o{ TopicCommonErrors : "by conceptKey"

    TaskCard {
        String id PK
        String tenantId FK, UK "unique with studentId, questionId"
        String studentId FK, UK
        String questionId FK, UK
        BinColor currentBin
        DateTime dueDate "SM-2"
        Float easeFactor
        Int reviewCount
    }
    ConfidenceBand {
        String id PK
        String tenantId FK, UK "unique with studentId, topicId, board, grade"
        String studentId FK, UK
        String topicId UK "no FK"
        String board FK, UK
        String grade FK, UK
        BandLevel band "null until three papers"
    }
    GardenState {
        String id PK
        String tenantId FK, UK "unique with studentId"
        String studentId FK, UK
        Int streak
        Int freezeCredits
    }
    DailyStudyPlan {
        String id PK
        String tenantId FK, UK "unique with studentId, dayKey"
        String studentId FK, UK
        String dayKey UK "IST day"
        JsonList items
    }
    WeeklySheet {
        String id PK
        String tenantId FK, UK "unique with studentId, weekKey"
        String studentId FK, UK
        String weekKey UK "ISO week"
        JsonList sections
    }
    TopicCommonErrors {
        String id PK
        String tenantId FK, UK "unique with conceptKey"
        String conceptKey UK "the Topic's"
        Json errors
        DateTime checkedAt "when the job last looked"
        DateTime refreshedAt "when the model last wrote"
    }
```

## 7. Follow-up, messages and moderation

```mermaid
erDiagram
    User ||--o{ Homework : "student"
    User ||--o{ Homework : "teacher"
    Paper ||..o{ Homework : "paperId, no FK"
    User ||--o{ Notification : "to"
    User ||--o{ QuestionReport : "raised by"
    Question ||..o{ QuestionReport : "questionId, no FK"
    User ||--o{ PTMReport : "student"
    User ||--o{ PTMReport : "teacher"
    Paper ||..o{ PeerPair : "paperId, no FK"
    Question ||..o{ PeerPair : "questionId, no FK"

    Homework {
        String id PK
        String tenantId FK, UK "unique with paperId, studentId"
        String paperId UK
        String studentId FK, UK
        String teacherId FK
        HomeworkStatus status "PREVIEW, SENT, COMPLETED"
        JsonList items "the draft"
        JsonList sentItems "what the child reads"
        DateTime draftedAt "Send must name it"
    }
    Notification {
        String id PK
        String tenantId FK
        String studentId FK
        NotificationType type "DUE_CARDS, FORMULA_BRUSHUP, PARENT_DIGEST"
        StringList channels "IN_APP, EMAIL"
        NotificationStatus status
        String dedupeKey UK "starts with the tenant id"
    }
    QuestionReport {
        String id PK
        String tenantId FK
        String questionId "no FK"
        String studentId FK
        String reason
        ReportStatus status
    }
    PeerPair {
        String id PK
        String tenantId FK
        String paperId "no FK"
        String questionId "no FK"
        String teachStudentId
        StringList helpStudentIds
        PeerStatus status
    }
    PTMReport {
        String id PK
        String tenantId FK, UK "unique with studentId, teacherId, termStart, termEnd"
        String studentId FK, UK
        String teacherId FK, UK
        DateTime termStart UK
        DateTime termEnd UK
    }
```

`PeerPair` and `PTMReport` are in the schema, but no code in `apps/` or `packages/`
reads or writes them today.

## 8. Journeys

### 8.1 Setting up a school

```mermaid
sequenceDiagram
    autonumber
    participant Boot as API boot and seed
    actor Op as CWY super admin
    actor Adm as School admin
    actor Stu as Student
    participant API as API
    participant DB as PostgreSQL

    Boot->>DB: upsert Tenant FIRST_PARTY, and the super admin User and Account from env
    Boot->>DB: seed: CurriculumBoard, CurriculumGrade, AcademicYear, Subject to SubTopic, Question, ScaffoldLevel, Paper, all GLOBAL
    Op->>API: create a school with its boards and first admin
    rect rgba(46, 74, 28, 0.08)
        Note over API,DB: one transaction
        API->>DB: insert Tenant SCHOOL, currentAcademicYearId = the active year
        API->>DB: setTenantBoards: insert TenantBoard
        API->>DB: offerFullCurriculum: insert TenantGradeOffering and TenantChapterOffering for every grade taught on those boards
    end
    API->>DB: insert TenantAuditLog TENANT_CREATED
    API->>DB: createStaff: User and Account via Better Auth, TenantMembership SCHOOL_ADMIN with provisionedByPlatform
    Adm->>API: Curriculum: untick what the school skips
    API->>DB: replace TenantGradeOffering, TenantChapterOffering, TenantSubTopicExclusion for the school's year
    Adm->>API: Staff: add a teacher, optionally with their classes
    API->>DB: insert User and Account, or attach an existing verified User
    API->>DB: upsert TenantMembership on tenantId and userId
    API->>DB: optional ClassroomTeacherScope rows and Classroom.classTeacherMembershipId
    Adm->>API: Classrooms: board, grade, section
    API->>DB: read TenantBoard and TenantGradeOffering, refuse a cohort the school does not offer
    API->>DB: insert Classroom, code unique per tenant and year
    API->>DB: replace ClassroomTeacherScope, set the class teacher
    Adm->>API: Students: import name, class code and each student's sign-in ID
    loop each row
        API->>DB: User and Account via Better Auth, then TENANT_MANAGED and mustChangePassword
        API->>DB: TenantMembership STUDENT, StudentMembershipProfile, StudentScopePeriod ONBOARDING
        API->>DB: TenantLoginIdentifier, unique on tenantId and the normalised ID
        API->>DB: ClassroomEnrollment and TenantAuditLog STUDENT_CREATED
    end
    Stu->>API: sign in at /school/slug with the school ID
    API->>DB: read TenantLoginIdentifier, User and TenantMembership
    API->>DB: insert Session
```

The order matters because each step reads the one before it. A classroom is refused
unless the school offers its board and grade, and an import names a classroom by its
code. The seed writes content and the first-party workspace's offerings and classrooms.
It creates no people.

### 8.2 A teacher's paper, from upload to publish

```mermaid
sequenceDiagram
    autonumber
    actor T as Teacher
    participant API as API
    participant S3 as S3
    participant Q as BullMQ on Redis
    participant W as Worker
    participant DB as PostgreSQL

    T->>API: POST /uploads/paper-presign
    API-->>T: presigned PUT, key chosen by the API under tenants/tenantId/papers/userId
    T->>S3: PUT the PDF
    T->>API: POST /teacher/custom-upload with s3Key, classroomId, subjectId
    API->>DB: check the key prefix, and ClassroomTeacherScope for that class and subject
    API->>DB: insert CustomPaper, status processing
    API->>Q: enqueue custom-paper-extract, jobId = customPaperId
    API->>DB: upsert Job CUSTOM_PAPER_EXTRACT, waiting
    Q->>W: deliver
    W->>DB: Job active
    W->>S3: GET the PDF, size-capped
    W->>DB: look for a solved CustomPaper with the same contentHash in this tenant
    W->>W: solve through OpenRouter, file each row under a SubTopic, draft two similar questions per row
    W->>DB: update CustomPaper: status review, items, contentHash
    W->>DB: Job completed
    T->>API: review and edit rows in the paper editor
    API->>DB: update CustomPaper.items
    T->>API: POST /teacher/custom-papers/ID/publish
    rect rgba(46, 74, 28, 0.08)
        Note over API,DB: one transaction
        API->>DB: claim CustomPaper: status publishing, only where publishedPaperId is null
        API->>DB: untagged rows only: upsert Unit 'Uploaded papers', a Topic named after the paper, a SubTopic per concept
        loop each row
            API->>DB: insert the row's Question, TENANT, and one Question per similar question
            API->>DB: insert QuestionVariantGroup, set variantGroupId on all of them
        end
        API->>DB: insert Paper: TENANT, TEACHER_UPLOAD, classroomId, questionIds
        API->>DB: update CustomPaper: status published, publishedPaperId
    end
```

A paper typed in by hand starts as a `CustomPaper` with status `draft` and no file, then
joins the same editor and publish. A CWY past paper takes the same path from the
first-party workspace with `isGlobal` set. It publishes `GLOBAL` with an `examYear` and
no classroom.

### 8.3 A student sits a paper

```mermaid
sequenceDiagram
    autonumber
    actor S as Student
    actor T as Teacher
    participant API as API
    participant Q as BullMQ on Redis
    participant W as Worker
    participant DB as PostgreSQL

    S->>API: POST /student-papers with paperId
    API->>DB: look for an in_progress StudentPaper for this tenant, student and paper
    opt no open sitting
        API->>DB: insert StudentPaper, journey SIMILAR_QUESTIONS
    end
    S->>API: open a question
    API->>DB: upsert QuestionTiming on studentPaperId and questionId
    Note over S,API: tab blur, paste and similar signals append IntegrityEvent rows
    opt tries 2 and 3 of a SIMILAR_QUESTIONS sitting
        S->>API: GET /student-papers/spId/rungs/questionId
        API->>DB: read LadderRung, opened when the try before was graded wrong
    end
    S->>API: POST /student-papers/spId/attempts
    alt MCQ answered with an option
        API->>DB: finalizeAttempt, one transaction
        Note over API,DB: upsert Attempt on studentPaperId, questionId, attemptIndex<br/>wrong with tries left: insert LadderRung, first write wins<br/>question closed: upsert QuestionResult and TaskCard
        API-->>S: verdict and the help for this try
    else typed or scanned written answer
        API->>DB: upsert Attempt, isCorrect null, with servedQuestionId and s3Key
        API->>Q: enqueue ai-grade, jobId studentPaperId:questionId:attemptIndex
        API->>DB: upsert Job AI_GRADE, waiting
        API-->>S: pending, with the jobId
        Q->>W: deliver
        W->>DB: refuse if the payload tenant differs from StudentPaper.tenantId
        alt attempt already graded
            W->>DB: read the stored verdict, write nothing
        else model unsure, or scan confidence missing or below 0.5
            W->>DB: set Attempt.reviewReason, no bucket and no marks
        else graded
            W->>DB: finalizeAttempt, the same transaction as the MCQ path
        end
        W->>API: publish question-graded on Redis
        API-->>S: SSE event
    end
    S->>API: POST /student-papers/spId/submit
    API->>DB: set StudentPaper submitted, only if it is not already
    API->>DB: closeOpenLadders: each open question closes Pink, with a QuestionResult and TaskCard
    API->>DB: upsert Job REPORT_GENERATION, id = studentPaperId
    API->>Q: enqueue report-generation
    API->>DB: recompute ConfidenceBand, off the request path
    Q->>W: deliver
    W->>W: warm four reports in the Redis cache, no database write
    opt a teacher reviews a flagged answer
        T->>API: POST /answer-reviews/ID/resolve with a bucket
        API->>DB: set Attempt.teacherBin and reviewedById, only if still unset
        API->>Q: enqueue answer-review
        Q->>W: deliver
        W->>DB: claim Attempt.reviewedAt, then finalizeAttempt with the teacher's bucket
    end
```

Both grading paths end in `finalizeAttempt` in `packages/core`, so the bucket, marks and
card follow one rule. A re-delivered grading job finds `isCorrect` already set and
returns the stored verdict: running `finalizeAttempt` again would reset the card's SM-2
schedule.

Practice by topic runs on this same ladder. It upserts a `Paper` with a synthetic
`practice_…` id (with the tenant in it for a school), mode `PRACTICE`, and sits it like
an exam. Drills, scaffold work and card re-attempts are graded at once and write
`PracticeResult` instead.

### 8.4 What the scheduled jobs write

```mermaid
flowchart LR
    CE["common-errors<br/>01:30 daily"] -->|"reads wrong Attempts on practice papers"| TCE[("TopicCommonErrors<br/>upsert on tenantId + conceptKey")]
    SP["study-plan<br/>03:00 daily"] -->|"reads TaskCard and ConfidenceBand"| DSP[("DailyStudyPlan<br/>upsert on tenantId + studentId + dayKey")]
    WS["weekly sheet<br/>06:00 Monday"] --> WSH[("WeeklySheet<br/>upsert on tenantId + studentId + weekKey")]
    DC["due cards<br/>18:00 daily"] -->|"reads TaskCard.dueDate"| NTF[("Notification<br/>insert-claim on dedupeKey, then send")]
    WS --> NTF
    PD["parent digest<br/>18:00 Sunday"] --> NTF
    FB["formula brush-up<br/>every 90 days"] --> NTF
```

All times are IST. A notification row is inserted **before** anything is sent. A cron
re-run that hits the same `dedupeKey` gets a unique violation and skips the student.

The rest of the learning loop is written during a request:

| Table                 | Written when                                                         | By                                      |
| --------------------- | -------------------------------------------------------------------- | --------------------------------------- |
| `TaskCard`            | a question closes (create or reset); a student reviews a card (SM-2) | `finalizeAttempt`; dashboard routes     |
| `PracticeResult`      | a practice, scaffold or card re-attempt answer                       | practice, scaffold and dashboard routes |
| `ConfidenceBand`      | a paper is submitted                                                 | `recomputeConfidenceBands` in core      |
| `GardenState`         | the student is active that day                                       | `packages/core/src/garden.ts`           |
| `Homework`            | a teacher drafts (`PREVIEW`) and sends (`SENT`)                      | `packages/core/src/reports/service.ts`  |
| `QuestionReport`      | a student flags a question                                           | questions route                         |
| `TeacherResourcePick` | a teacher ticks or unticks a resource                                | teacher reports route                   |
| `TheoryNote`          | CWY uploads a note in the curriculum console                         | curriculum route                        |

## 9. Idempotent writes and where the tenant sits in a key

Every assessment write has a natural key and upserts on it, so a retry, a double-click
or a cron re-run lands on the same row (AGENTS.md rule 3). A key built from a
`studentPaperId` or `sessionId` needs no tenant: those ids are cuids bound to one
workspace for good. A key built from a `studentId` must include the tenant, because the
same person can study in two workspaces (rule 6). All of the below were checked against
the schema.

| Table                 | Natural key                                              | Tenant in the key                      | How a repeat is absorbed                                         |
| --------------------- | -------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------- |
| `Attempt`             | `studentPaperId, questionId, attemptIndex`               | No, implied by `studentPaperId`        | upsert; a pending attempt is updated in place                    |
| `LadderRung`          | `studentPaperId, questionId, attemptIndex` (primary key) | No                                     | insert that skips a duplicate; first write wins, never re-picked |
| `QuestionResult`      | `studentPaperId, questionId`                             | No                                     | upsert, in the same transaction as the attempt                   |
| `QuestionTiming`      | `studentPaperId, questionId` (primary key)               | No                                     | upsert                                                           |
| `TaskCard`            | `tenantId, studentId, questionId`                        | **Yes**                                | upsert; a graded attempt is never finalised twice                |
| `PracticeResult`      | `sessionId, questionId`                                  | No, `sessionId` is a `StudentPaper` id | upsert, latest verdict wins                                      |
| `ConfidenceBand`      | `tenantId, studentId, topicId, board, grade`             | **Yes**                                | upsert                                                           |
| `GardenState`         | `tenantId, studentId`                                    | **Yes**                                | upsert                                                           |
| `DailyStudyPlan`      | `tenantId, studentId, dayKey`                            | **Yes**                                | upsert                                                           |
| `WeeklySheet`         | `tenantId, studentId, weekKey`                           | **Yes**                                | upsert                                                           |
| `Homework`            | `tenantId, paperId, studentId`                           | **Yes**, a SEED paper is global        | upsert                                                           |
| `PTMReport`           | `tenantId, studentId, teacherId, termStart, termEnd`     | **Yes**                                | not written today                                                |
| `Notification`        | `dedupeKey`, built as `tenantId:kind:studentId:…`        | **Yes**, as the first segment          | insert-claim before sending; a unique violation means skip       |
| `TopicCommonErrors`   | `tenantId, conceptKey`                                   | **Yes**                                | upsert                                                           |
| `TeacherResourcePick` | `tenantId, subtopicId, kind, url`                        | **Yes**                                | toggled                                                          |
| `Job`                 | `id`, the BullMQ job id                                  | No, the worker checks `tenantId`       | upsert; a re-queue resets the row                                |

A `Job` id is `studentPaperId:questionId:attemptIndex` for grading, the `studentPaperId`
for a report and the `customPaperId` for an extraction. The tenant travels in the
payload and in the `tenantId` column, and the worker refuses a job whose tenant differs
from its root row's.

Three writes have no unique key and use a conditional update instead, so only one
caller wins:

- **Submitting a sitting**: `StudentPaper` flips to `submitted` only where it is not
  already. Only the winner closes open ladders and enqueues the report.
- **Publishing a paper**: `CustomPaper` moves to `publishing` only where
  `publishedPaperId` is null.
- **A teacher's review**: `Attempt.teacherBin` is set only where it is null, and the
  worker claims `reviewedAt` before it finalises.

The setup tables are keyed the same way: `TenantMembership(tenantId, userId)`,
`TenantLoginIdentifier(tenantId, identifierNormalized)`,
`Classroom(tenantId, academicYearId, code)`, `ClassroomEnrollment(classroomId,
membershipId)`, `TenantGradeOffering(tenantId, academicYearId, board, grade)`,
`TenantChapterOffering(tenantId, topicId)`, `TenantSubTopicExclusion(tenantId,
subtopicId)`, and `key` on every curriculum node. Content does not put the tenant in a
key. It uses `visibility` with `ownerTenantId` and a CHECK constraint instead. Outside the
database, rule 6 applies the same way to cache keys and S3 prefixes.

## 10. Things to know when reading the schema

- **Ids with no foreign key** are drawn dashed. The ones that matter:
  `Attempt.questionId` and `servedQuestionId`; both question ids on `LadderRung`;
  `QuestionTiming` and `IntegrityEvent`, which have no relation to `StudentPaper` at all,
  so deleting a sitting does not cascade to them; `PracticeResult.sessionId`;
  `ConfidenceBand.topicId`; `Homework.paperId`; `QuestionReport.questionId`;
  `Job.studentPaperId`; `CustomPaper.subjectId` and `publishedPaperId`. `Paper.createdBy`
  has none on purpose: seeded papers have no user.
- **`Paper.questionIds` is an array**, not a join table. It holds the order of the
  paper. Similar questions are never in it.
- **A paper's reports are not stored.** The report job warms a Redis cache, and `Job`
  records only its status.
- **Publishing an upload can write curriculum rows.** Rows not filed under a real
  sub-topic land in an `Uploaded papers` unit, under a `Topic` named after the paper,
  with a `SubTopic` per concept. They are written through the same upserts as the seed,
  and take the column default, `GLOBAL`. The concept picker leaves them out.
- **Two retired or transitional columns.** `Question.answerUnlockSeconds` is retired and
  must not be read. `Attempt.servedQuestionId` is nullable only until the contract
  migration; older attempts were backfilled to `questionId`.
- **`StudentPaper.journey` defaults to `SAME_QUESTION`** on purpose. New code sets
  `SIMILAR_QUESTIONS` at every create, so a sitting an older instance creates during a
  deploy runs the flow that instance can serve.
