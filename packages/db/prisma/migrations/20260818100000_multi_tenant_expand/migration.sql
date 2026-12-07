CREATE TYPE "TenantType" AS ENUM ('FIRST_PARTY', 'SCHOOL');

CREATE TYPE "TenantStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'ARCHIVED');

CREATE TYPE "PlatformRole" AS ENUM ('USER', 'PLATFORM_ADMIN', 'PLATFORM_SUPER_ADMIN');

CREATE TYPE "MembershipRole" AS ENUM ('SCHOOL_ADMIN', 'COUNSELLOR', 'TEACHER', 'STUDENT');

CREATE TYPE "MembershipStatus" AS ENUM ('INVITED', 'ACTIVE', 'SUSPENDED', 'LEFT');

CREATE TYPE "CredentialMode" AS ENUM ('SELF_MANAGED', 'TENANT_MANAGED');

CREATE TYPE "SignupPolicy" AS ENUM ('CLOSED', 'ROSTER_ACTIVATION', 'INVITE_CODE', 'OPEN_APPROVAL');

CREATE TYPE "ContentVisibility" AS ENUM ('GLOBAL', 'TENANT');

CREATE TYPE "LoginIdentifierType" AS ENUM ('EMAIL', 'USERNAME', 'ADMISSION_NUMBER', 'ROLL_NUMBER');

CREATE TYPE "AuditAction" AS ENUM ('TENANT_CREATED', 'TENANT_UPDATED', 'TENANT_SUSPENDED', 'TENANT_ARCHIVED', 'MEMBERSHIP_CREATED', 'MEMBERSHIP_ROLE_CHANGED', 'MEMBERSHIP_STATUS_CHANGED', 'STUDENT_CREATED', 'STUDENT_BULK_IMPORTED', 'STAFF_CREATED', 'CLASSROOM_CREATED', 'CLASSROOM_ASSIGNED', 'CLASSROOM_ENROLLED', 'IDENTIFIER_CREATED', 'IDENTIFIER_DEACTIVATED', 'PASSWORD_RESET_ISSUED', 'SESSIONS_REVOKED', 'CREDENTIAL_MODE_CONVERTED', 'BOOTSTRAP_ADMIN_RECONCILED', 'DEVELOPMENT_BYPASS_LOGIN', 'SUPPORT_ACCESS');

ALTER TABLE "StudentScopePeriod" DROP CONSTRAINT "StudentScopePeriod_studentId_fkey";

DROP INDEX "ConfidenceBand_studentId_board_grade_idx";

DROP INDEX "ConfidenceBand_studentId_topicId_board_grade_key";

DROP INDEX "CustomPaper_board_grade_idx";

DROP INDEX "CustomPaper_teacherId_contentHash_idx";

DROP INDEX "CustomPaper_teacherId_createdAt_idx";

DROP INDEX "DailyStudyPlan_studentId_dayKey_key";

DROP INDEX "DailyStudyPlan_studentId_idx";

DROP INDEX "Homework_paperId_idx";

DROP INDEX "Homework_paperId_studentId_key";

DROP INDEX "Homework_studentId_idx";

DROP INDEX "Job_state_createdAt_idx";

DROP INDEX "Job_studentId_idx";

DROP INDEX "Notification_studentId_createdAt_idx";

DROP INDEX "PTMReport_studentId_idx";

DROP INDEX "PTMReport_studentId_teacherId_termStart_termEnd_key";

DROP INDEX "PTMReport_teacherId_idx";

DROP INDEX "Paper_board_grade_source_school_idx";

DROP INDEX "PeerPair_paperId_idx";

DROP INDEX "PeerPair_paperId_status_idx";

DROP INDEX "PracticeResult_studentId_idx";

DROP INDEX "PracticeResult_studentId_questionId_idx";

DROP INDEX "QuestionReport_status_createdAt_idx";

DROP INDEX "QuestionReport_studentId_idx";

DROP INDEX "StudentPaper_studentId_idx";

DROP INDEX "StudentPaper_studentId_paperId_status_idx";

DROP INDEX "StudentScopePeriod_studentId_endedAt_idx";

DROP INDEX "StudentScopePeriod_studentId_startedAt_idx";

DROP INDEX "TaskCard_studentId_currentBin_idx";

DROP INDEX "TaskCard_studentId_dueDate_idx";

DROP INDEX "TaskCard_studentId_questionId_key";

DROP INDEX "User_board_grade_idx";

DROP INDEX "User_role_idx";

DROP INDEX "User_school_idx";

DROP INDEX "WeeklySheet_studentId_idx";

DROP INDEX "WeeklySheet_studentId_weekKey_key";

ALTER TABLE "ConfidenceBand" ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "CustomPaper" DROP COLUMN "school",
ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "DailyStudyPlan" ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "GardenState" DROP CONSTRAINT "GardenState_pkey",
ADD COLUMN     "id" TEXT NOT NULL,
ADD COLUMN     "tenantId" TEXT NOT NULL,
ADD CONSTRAINT "GardenState_pkey" PRIMARY KEY ("id");

ALTER TABLE "Homework" ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "Job" ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "Notification" ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "PTMReport" ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "Paper" DROP COLUMN "school",
ADD COLUMN     "ownerTenantId" TEXT,
ADD COLUMN     "visibility" "ContentVisibility" NOT NULL DEFAULT 'GLOBAL';

ALTER TABLE "PeerPair" ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "PracticeResult" ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "Question" ADD COLUMN     "ownerTenantId" TEXT,
ADD COLUMN     "visibility" "ContentVisibility" NOT NULL DEFAULT 'GLOBAL';

ALTER TABLE "QuestionReport" ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "StudentPaper" ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "StudentScopePeriod" DROP COLUMN "studentId",
ADD COLUMN     "membershipId" TEXT NOT NULL,
ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "TaskCard" ADD COLUMN     "tenantId" TEXT NOT NULL;

ALTER TABLE "User" DROP COLUMN "board",
DROP COLUMN "grade",
DROP COLUMN "role",
DROP COLUMN "school",
DROP COLUMN "teacherSubject",
ADD COLUMN     "credentialManagerTenantId" TEXT,
ADD COLUMN     "credentialMode" "CredentialMode" NOT NULL DEFAULT 'SELF_MANAGED',
ADD COLUMN     "isBootstrapAdmin" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "passwordChangedAt" TIMESTAMP(3),
ADD COLUMN     "platformRole" "PlatformRole" NOT NULL DEFAULT 'USER';

ALTER TABLE "WeeklySheet" ADD COLUMN     "tenantId" TEXT NOT NULL;

DROP TYPE "Role";

CREATE TABLE "Tenant" (
    "id" TEXT NOT NULL,
    "type" "TenantType" NOT NULL DEFAULT 'SCHOOL',
    "status" "TenantStatus" NOT NULL DEFAULT 'ACTIVE',
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "signupPolicy" "SignupPolicy" NOT NULL DEFAULT 'CLOSED',
    "teachersMayCreateStudents" BOOLEAN NOT NULL DEFAULT false,
    "teachersMayResetStudents" BOOLEAN NOT NULL DEFAULT false,
    "studentsMayEditOwnName" BOOLEAN NOT NULL DEFAULT false,
    "logoUrl" TEXT,
    "themeColor" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TenantDomain" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "hostname" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantDomain_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TenantMembership" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "MembershipRole" NOT NULL,
    "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdByMembershipId" TEXT,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantMembership_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StudentMembershipProfile" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "section" TEXT,
    "admissionNumber" TEXT,
    "rollNumber" TEXT,
    "activatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentMembershipProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TeacherAssignment" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherAssignment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Classroom" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "board" "Board" NOT NULL,
    "grade" "Grade" NOT NULL,
    "section" TEXT,
    "academicYear" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Classroom_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ClassroomTeacher" (
    "id" TEXT NOT NULL,
    "classroomId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assignmentType" TEXT NOT NULL DEFAULT 'SUBJECT_TEACHER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassroomTeacher_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ClassroomEnrollment" (
    "id" TEXT NOT NULL,
    "classroomId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassroomEnrollment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TenantLoginIdentifier" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "LoginIdentifierType" NOT NULL,
    "identifierNormalized" TEXT NOT NULL,
    "displayIdentifier" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantLoginIdentifier_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TenantAuditLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "action" "AuditAction" NOT NULL,
    "actorUserId" TEXT,
    "actorMembershipId" TEXT,
    "targetUserId" TEXT,
    "targetMembershipId" TEXT,
    "targetResourceId" TEXT,
    "metadata" JSONB,
    "requestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenantAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Tenant_slug_key" ON "Tenant"("slug");

CREATE INDEX "Tenant_status_idx" ON "Tenant"("status");

CREATE INDEX "Tenant_type_status_idx" ON "Tenant"("type", "status");

CREATE UNIQUE INDEX "TenantDomain_hostname_key" ON "TenantDomain"("hostname");

CREATE INDEX "TenantDomain_tenantId_idx" ON "TenantDomain"("tenantId");

CREATE INDEX "TenantMembership_tenantId_role_status_idx" ON "TenantMembership"("tenantId", "role", "status");

CREATE INDEX "TenantMembership_userId_status_idx" ON "TenantMembership"("userId", "status");

CREATE UNIQUE INDEX "TenantMembership_tenantId_userId_key" ON "TenantMembership"("tenantId", "userId");

CREATE UNIQUE INDEX "StudentMembershipProfile_membershipId_key" ON "StudentMembershipProfile"("membershipId");

CREATE INDEX "StudentMembershipProfile_tenantId_board_grade_idx" ON "StudentMembershipProfile"("tenantId", "board", "grade");

CREATE INDEX "StudentMembershipProfile_tenantId_admissionNumber_idx" ON "StudentMembershipProfile"("tenantId", "admissionNumber");

CREATE INDEX "StudentMembershipProfile_tenantId_rollNumber_idx" ON "StudentMembershipProfile"("tenantId", "rollNumber");

CREATE INDEX "TeacherAssignment_tenantId_subjectId_idx" ON "TeacherAssignment"("tenantId", "subjectId");

CREATE INDEX "TeacherAssignment_membershipId_idx" ON "TeacherAssignment"("membershipId");

CREATE UNIQUE INDEX "TeacherAssignment_membershipId_subjectId_key" ON "TeacherAssignment"("membershipId", "subjectId");

CREATE INDEX "Classroom_tenantId_board_grade_idx" ON "Classroom"("tenantId", "board", "grade");

CREATE UNIQUE INDEX "Classroom_tenantId_name_academicYear_key" ON "Classroom"("tenantId", "name", "academicYear");

CREATE INDEX "ClassroomTeacher_membershipId_idx" ON "ClassroomTeacher"("membershipId");

CREATE INDEX "ClassroomTeacher_tenantId_idx" ON "ClassroomTeacher"("tenantId");

CREATE UNIQUE INDEX "ClassroomTeacher_classroomId_membershipId_key" ON "ClassroomTeacher"("classroomId", "membershipId");

CREATE INDEX "ClassroomEnrollment_membershipId_idx" ON "ClassroomEnrollment"("membershipId");

CREATE INDEX "ClassroomEnrollment_tenantId_idx" ON "ClassroomEnrollment"("tenantId");

CREATE UNIQUE INDEX "ClassroomEnrollment_classroomId_membershipId_key" ON "ClassroomEnrollment"("classroomId", "membershipId");

CREATE INDEX "TenantLoginIdentifier_userId_active_idx" ON "TenantLoginIdentifier"("userId", "active");

CREATE INDEX "TenantLoginIdentifier_tenantId_type_idx" ON "TenantLoginIdentifier"("tenantId", "type");

CREATE UNIQUE INDEX "TenantLoginIdentifier_tenantId_identifierNormalized_key" ON "TenantLoginIdentifier"("tenantId", "identifierNormalized");

CREATE INDEX "TenantAuditLog_tenantId_createdAt_idx" ON "TenantAuditLog"("tenantId", "createdAt");

CREATE INDEX "TenantAuditLog_actorUserId_createdAt_idx" ON "TenantAuditLog"("actorUserId", "createdAt");

CREATE INDEX "TenantAuditLog_targetUserId_createdAt_idx" ON "TenantAuditLog"("targetUserId", "createdAt");

CREATE INDEX "TenantAuditLog_action_createdAt_idx" ON "TenantAuditLog"("action", "createdAt");

CREATE INDEX "ConfidenceBand_tenantId_studentId_board_grade_idx" ON "ConfidenceBand"("tenantId", "studentId", "board", "grade");

CREATE UNIQUE INDEX "ConfidenceBand_tenantId_studentId_topicId_board_grade_key" ON "ConfidenceBand"("tenantId", "studentId", "topicId", "board", "grade");

CREATE INDEX "CustomPaper_tenantId_teacherId_createdAt_idx" ON "CustomPaper"("tenantId", "teacherId", "createdAt");

CREATE INDEX "CustomPaper_tenantId_contentHash_idx" ON "CustomPaper"("tenantId", "contentHash");

CREATE INDEX "CustomPaper_tenantId_board_grade_idx" ON "CustomPaper"("tenantId", "board", "grade");

CREATE INDEX "DailyStudyPlan_tenantId_studentId_idx" ON "DailyStudyPlan"("tenantId", "studentId");

CREATE UNIQUE INDEX "DailyStudyPlan_tenantId_studentId_dayKey_key" ON "DailyStudyPlan"("tenantId", "studentId", "dayKey");

CREATE INDEX "GardenState_studentId_idx" ON "GardenState"("studentId");

CREATE UNIQUE INDEX "GardenState_tenantId_studentId_key" ON "GardenState"("tenantId", "studentId");

CREATE INDEX "Homework_tenantId_paperId_idx" ON "Homework"("tenantId", "paperId");

CREATE INDEX "Homework_tenantId_studentId_idx" ON "Homework"("tenantId", "studentId");

CREATE UNIQUE INDEX "Homework_tenantId_paperId_studentId_key" ON "Homework"("tenantId", "paperId", "studentId");

CREATE INDEX "Job_tenantId_studentId_idx" ON "Job"("tenantId", "studentId");

CREATE INDEX "Job_tenantId_state_createdAt_idx" ON "Job"("tenantId", "state", "createdAt");

CREATE INDEX "Notification_tenantId_studentId_createdAt_idx" ON "Notification"("tenantId", "studentId", "createdAt");

CREATE INDEX "PTMReport_tenantId_teacherId_idx" ON "PTMReport"("tenantId", "teacherId");

CREATE INDEX "PTMReport_tenantId_studentId_idx" ON "PTMReport"("tenantId", "studentId");

CREATE UNIQUE INDEX "PTMReport_tenantId_studentId_teacherId_termStart_termEnd_key" ON "PTMReport"("tenantId", "studentId", "teacherId", "termStart", "termEnd");

CREATE INDEX "Paper_visibility_board_grade_source_idx" ON "Paper"("visibility", "board", "grade", "source");

CREATE INDEX "Paper_ownerTenantId_board_grade_source_idx" ON "Paper"("ownerTenantId", "board", "grade", "source");

CREATE INDEX "PeerPair_tenantId_paperId_idx" ON "PeerPair"("tenantId", "paperId");

CREATE INDEX "PeerPair_tenantId_paperId_status_idx" ON "PeerPair"("tenantId", "paperId", "status");

CREATE INDEX "PracticeResult_tenantId_studentId_idx" ON "PracticeResult"("tenantId", "studentId");

CREATE INDEX "PracticeResult_tenantId_studentId_questionId_idx" ON "PracticeResult"("tenantId", "studentId", "questionId");

CREATE INDEX "Question_ownerTenantId_board_grade_idx" ON "Question"("ownerTenantId", "board", "grade");

CREATE INDEX "Question_visibility_board_grade_idx" ON "Question"("visibility", "board", "grade");

CREATE INDEX "QuestionReport_tenantId_status_createdAt_idx" ON "QuestionReport"("tenantId", "status", "createdAt");

CREATE INDEX "QuestionReport_tenantId_studentId_idx" ON "QuestionReport"("tenantId", "studentId");

CREATE INDEX "StudentPaper_tenantId_studentId_idx" ON "StudentPaper"("tenantId", "studentId");

CREATE INDEX "StudentPaper_tenantId_studentId_paperId_status_idx" ON "StudentPaper"("tenantId", "studentId", "paperId", "status");

CREATE INDEX "StudentScopePeriod_membershipId_startedAt_idx" ON "StudentScopePeriod"("membershipId", "startedAt");

CREATE INDEX "StudentScopePeriod_membershipId_endedAt_idx" ON "StudentScopePeriod"("membershipId", "endedAt");

CREATE INDEX "StudentScopePeriod_tenantId_idx" ON "StudentScopePeriod"("tenantId");

CREATE INDEX "TaskCard_tenantId_studentId_dueDate_idx" ON "TaskCard"("tenantId", "studentId", "dueDate");

CREATE INDEX "TaskCard_tenantId_studentId_currentBin_idx" ON "TaskCard"("tenantId", "studentId", "currentBin");

CREATE UNIQUE INDEX "TaskCard_tenantId_studentId_questionId_key" ON "TaskCard"("tenantId", "studentId", "questionId");

CREATE INDEX "User_platformRole_idx" ON "User"("platformRole");

CREATE INDEX "User_credentialManagerTenantId_idx" ON "User"("credentialManagerTenantId");

CREATE INDEX "WeeklySheet_tenantId_studentId_idx" ON "WeeklySheet"("tenantId", "studentId");

CREATE UNIQUE INDEX "WeeklySheet_tenantId_studentId_weekKey_key" ON "WeeklySheet"("tenantId", "studentId", "weekKey");

ALTER TABLE "User" ADD CONSTRAINT "User_credentialManagerTenantId_fkey" FOREIGN KEY ("credentialManagerTenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StudentScopePeriod" ADD CONSTRAINT "StudentScopePeriod_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "StudentScopePeriod" ADD CONSTRAINT "StudentScopePeriod_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TenantDomain" ADD CONSTRAINT "TenantDomain_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TenantMembership" ADD CONSTRAINT "TenantMembership_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TenantMembership" ADD CONSTRAINT "TenantMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TenantMembership" ADD CONSTRAINT "TenantMembership_createdByMembershipId_fkey" FOREIGN KEY ("createdByMembershipId") REFERENCES "TenantMembership"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "StudentMembershipProfile" ADD CONSTRAINT "StudentMembershipProfile_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TeacherAssignment" ADD CONSTRAINT "TeacherAssignment_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TeacherAssignment" ADD CONSTRAINT "TeacherAssignment_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Classroom" ADD CONSTRAINT "Classroom_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ClassroomTeacher" ADD CONSTRAINT "ClassroomTeacher_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ClassroomTeacher" ADD CONSTRAINT "ClassroomTeacher_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ClassroomEnrollment" ADD CONSTRAINT "ClassroomEnrollment_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ClassroomEnrollment" ADD CONSTRAINT "ClassroomEnrollment_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TenantLoginIdentifier" ADD CONSTRAINT "TenantLoginIdentifier_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TenantLoginIdentifier" ADD CONSTRAINT "TenantLoginIdentifier_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TenantAuditLog" ADD CONSTRAINT "TenantAuditLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TenantAuditLog" ADD CONSTRAINT "TenantAuditLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TenantAuditLog" ADD CONSTRAINT "TenantAuditLog_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TenantAuditLog" ADD CONSTRAINT "TenantAuditLog_actorMembershipId_fkey" FOREIGN KEY ("actorMembershipId") REFERENCES "TenantMembership"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Question" ADD CONSTRAINT "Question_ownerTenantId_fkey" FOREIGN KEY ("ownerTenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Paper" ADD CONSTRAINT "Paper_ownerTenantId_fkey" FOREIGN KEY ("ownerTenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "StudentPaper" ADD CONSTRAINT "StudentPaper_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TaskCard" ADD CONSTRAINT "TaskCard_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ConfidenceBand" ADD CONSTRAINT "ConfidenceBand_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PracticeResult" ADD CONSTRAINT "PracticeResult_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Job" ADD CONSTRAINT "Job_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Notification" ADD CONSTRAINT "Notification_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "GardenState" ADD CONSTRAINT "GardenState_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DailyStudyPlan" ADD CONSTRAINT "DailyStudyPlan_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WeeklySheet" ADD CONSTRAINT "WeeklySheet_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PeerPair" ADD CONSTRAINT "PeerPair_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Homework" ADD CONSTRAINT "Homework_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PTMReport" ADD CONSTRAINT "PTMReport_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CustomPaper" ADD CONSTRAINT "CustomPaper_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "QuestionReport" ADD CONSTRAINT "QuestionReport_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "tenant_single_first_party_uq"
  ON "Tenant" ("type")
  WHERE "type" = 'FIRST_PARTY';

ALTER TABLE "Question"
  ADD CONSTRAINT "question_visibility_owner_chk"
  CHECK (
    ("visibility" = 'GLOBAL' AND "ownerTenantId" IS NULL)
    OR ("visibility" = 'TENANT' AND "ownerTenantId" IS NOT NULL)
  );

ALTER TABLE "Paper"
  ADD CONSTRAINT "paper_visibility_owner_chk"
  CHECK (
    ("visibility" = 'GLOBAL' AND "ownerTenantId" IS NULL)
    OR ("visibility" = 'TENANT' AND "ownerTenantId" IS NOT NULL)
  );

ALTER TABLE "User"
  ADD CONSTRAINT "user_credential_manager_chk"
  CHECK (
    ("credentialMode" = 'TENANT_MANAGED' AND "credentialManagerTenantId" IS NOT NULL)
    OR ("credentialMode" = 'SELF_MANAGED' AND "credentialManagerTenantId" IS NULL)
  );

CREATE UNIQUE INDEX "student_scope_period_one_open_per_membership_uq"
  ON "StudentScopePeriod" ("membershipId")
  WHERE "endedAt" IS NULL;

CREATE UNIQUE INDEX "student_profile_admission_number_uq"
  ON "StudentMembershipProfile" ("tenantId", "admissionNumber")
  WHERE "admissionNumber" IS NOT NULL;

CREATE UNIQUE INDEX "student_profile_roll_number_uq"
  ON "StudentMembershipProfile" ("tenantId", "rollNumber")
  WHERE "rollNumber" IS NOT NULL;

CREATE UNIQUE INDEX "user_single_bootstrap_admin_uq"
  ON "User" ("isBootstrapAdmin")
  WHERE "isBootstrapAdmin" = true;

ALTER TABLE "StudentMembershipProfile"
  ADD CONSTRAINT "student_profile_grade_mvp_chk"
  CHECK ("grade" IN ('TEN', 'TWELVE'));

ALTER TABLE "Classroom"
  ADD CONSTRAINT "classroom_grade_mvp_chk"
  CHECK ("grade" IN ('TEN', 'TWELVE'));
