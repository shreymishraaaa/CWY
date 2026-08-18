-- Multi-tenancy: tenants, memberships, classrooms, local login identifiers and
-- audit, plus tenant ownership on every mutable product root.
--
-- Clean cutover, not expand/contract: this installation has no production data,
-- so the legacy columns (`User.role`, `User.school`, `Paper.school`, …) are
-- dropped in the same migration that adds their replacements rather than being
-- carried through a dual-write phase that would never be exercised.

-- CreateEnum
CREATE TYPE "TenantType" AS ENUM ('FIRST_PARTY', 'SCHOOL');

-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('USER', 'PLATFORM_ADMIN', 'PLATFORM_SUPER_ADMIN');

-- CreateEnum
CREATE TYPE "MembershipRole" AS ENUM ('SCHOOL_ADMIN', 'COUNSELLOR', 'TEACHER', 'STUDENT');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('INVITED', 'ACTIVE', 'SUSPENDED', 'LEFT');

-- CreateEnum
CREATE TYPE "CredentialMode" AS ENUM ('SELF_MANAGED', 'TENANT_MANAGED');

-- CreateEnum
CREATE TYPE "SignupPolicy" AS ENUM ('CLOSED', 'ROSTER_ACTIVATION', 'INVITE_CODE', 'OPEN_APPROVAL');

-- CreateEnum
CREATE TYPE "ContentVisibility" AS ENUM ('GLOBAL', 'TENANT');

-- CreateEnum
CREATE TYPE "LoginIdentifierType" AS ENUM ('EMAIL', 'USERNAME', 'ADMISSION_NUMBER', 'ROLL_NUMBER');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('TENANT_CREATED', 'TENANT_UPDATED', 'TENANT_SUSPENDED', 'TENANT_ARCHIVED', 'MEMBERSHIP_CREATED', 'MEMBERSHIP_ROLE_CHANGED', 'MEMBERSHIP_STATUS_CHANGED', 'STUDENT_CREATED', 'STUDENT_BULK_IMPORTED', 'STAFF_CREATED', 'CLASSROOM_CREATED', 'CLASSROOM_ASSIGNED', 'CLASSROOM_ENROLLED', 'IDENTIFIER_CREATED', 'IDENTIFIER_DEACTIVATED', 'PASSWORD_RESET_ISSUED', 'SESSIONS_REVOKED', 'CREDENTIAL_MODE_CONVERTED', 'BOOTSTRAP_ADMIN_RECONCILED', 'DEVELOPMENT_BYPASS_LOGIN', 'SUPPORT_ACCESS');

-- DropForeignKey
ALTER TABLE "StudentScopePeriod" DROP CONSTRAINT "StudentScopePeriod_studentId_fkey";

-- DropIndex
DROP INDEX "ConfidenceBand_studentId_board_grade_idx";

-- DropIndex
DROP INDEX "ConfidenceBand_studentId_topicId_board_grade_key";

-- DropIndex
DROP INDEX "CustomPaper_board_grade_idx";

-- DropIndex
DROP INDEX "CustomPaper_teacherId_contentHash_idx";

-- DropIndex
DROP INDEX "CustomPaper_teacherId_createdAt_idx";

-- DropIndex
DROP INDEX "DailyStudyPlan_studentId_dayKey_key";

-- DropIndex
DROP INDEX "DailyStudyPlan_studentId_idx";

-- DropIndex
DROP INDEX "Homework_paperId_idx";

-- DropIndex
DROP INDEX "Homework_paperId_studentId_key";

-- DropIndex
DROP INDEX "Homework_studentId_idx";

-- DropIndex
DROP INDEX "Job_state_createdAt_idx";

-- DropIndex
DROP INDEX "Job_studentId_idx";

-- DropIndex
DROP INDEX "Notification_studentId_createdAt_idx";

-- DropIndex
DROP INDEX "PTMReport_studentId_idx";

-- DropIndex
DROP INDEX "PTMReport_studentId_teacherId_termStart_termEnd_key";

-- DropIndex
DROP INDEX "PTMReport_teacherId_idx";

-- DropIndex
DROP INDEX "Paper_board_grade_source_school_idx";

-- DropIndex
DROP INDEX "PeerPair_paperId_idx";

-- DropIndex
DROP INDEX "PeerPair_paperId_status_idx";

-- DropIndex
DROP INDEX "PracticeResult_studentId_idx";

-- DropIndex
DROP INDEX "PracticeResult_studentId_questionId_idx";

-- DropIndex
DROP INDEX "QuestionReport_status_createdAt_idx";

-- DropIndex
DROP INDEX "QuestionReport_studentId_idx";

-- DropIndex
DROP INDEX "StudentPaper_studentId_idx";

-- DropIndex
DROP INDEX "StudentPaper_studentId_paperId_status_idx";

-- DropIndex
DROP INDEX "StudentScopePeriod_studentId_endedAt_idx";

-- DropIndex
DROP INDEX "StudentScopePeriod_studentId_startedAt_idx";

-- DropIndex
DROP INDEX "TaskCard_studentId_currentBin_idx";

-- DropIndex
DROP INDEX "TaskCard_studentId_dueDate_idx";

-- DropIndex
DROP INDEX "TaskCard_studentId_questionId_key";

-- DropIndex
DROP INDEX "User_board_grade_idx";

-- DropIndex
DROP INDEX "User_role_idx";

-- DropIndex
DROP INDEX "User_school_idx";

-- DropIndex
DROP INDEX "WeeklySheet_studentId_idx";

-- DropIndex
DROP INDEX "WeeklySheet_studentId_weekKey_key";

-- AlterTable
ALTER TABLE "ConfidenceBand" ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "CustomPaper" DROP COLUMN "school",
ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "DailyStudyPlan" ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "GardenState" DROP CONSTRAINT "GardenState_pkey",
ADD COLUMN     "id" TEXT NOT NULL,
ADD COLUMN     "tenantId" TEXT NOT NULL,
ADD CONSTRAINT "GardenState_pkey" PRIMARY KEY ("id");

-- AlterTable
ALTER TABLE "Homework" ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "PTMReport" ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Paper" DROP COLUMN "school",
ADD COLUMN     "ownerTenantId" TEXT,
ADD COLUMN     "visibility" "ContentVisibility" NOT NULL DEFAULT 'GLOBAL';

-- AlterTable
ALTER TABLE "PeerPair" ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "PracticeResult" ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Question" ADD COLUMN     "ownerTenantId" TEXT,
ADD COLUMN     "visibility" "ContentVisibility" NOT NULL DEFAULT 'GLOBAL';

-- AlterTable
ALTER TABLE "QuestionReport" ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "StudentPaper" ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "StudentScopePeriod" DROP COLUMN "studentId",
ADD COLUMN     "membershipId" TEXT NOT NULL,
ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "TaskCard" ADD COLUMN     "tenantId" TEXT NOT NULL;

-- AlterTable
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

-- AlterTable
ALTER TABLE "WeeklySheet" ADD COLUMN     "tenantId" TEXT NOT NULL;

-- DropEnum
DROP TYPE "Role";

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateTable
CREATE TABLE "TeacherAssignment" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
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

-- CreateTable
CREATE TABLE "ClassroomTeacher" (
    "id" TEXT NOT NULL,
    "classroomId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assignmentType" TEXT NOT NULL DEFAULT 'SUBJECT_TEACHER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassroomTeacher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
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

-- CreateTable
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

-- CreateTable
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

-- CreateIndex
CREATE UNIQUE INDEX "Tenant_slug_key" ON "Tenant"("slug");

-- CreateIndex
CREATE INDEX "Tenant_status_idx" ON "Tenant"("status");

-- CreateIndex
CREATE INDEX "Tenant_type_status_idx" ON "Tenant"("type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "TenantDomain_hostname_key" ON "TenantDomain"("hostname");

-- CreateIndex
CREATE INDEX "TenantDomain_tenantId_idx" ON "TenantDomain"("tenantId");

-- CreateIndex
CREATE INDEX "TenantMembership_tenantId_role_status_idx" ON "TenantMembership"("tenantId", "role", "status");

-- CreateIndex
CREATE INDEX "TenantMembership_userId_status_idx" ON "TenantMembership"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "TenantMembership_tenantId_userId_key" ON "TenantMembership"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentMembershipProfile_membershipId_key" ON "StudentMembershipProfile"("membershipId");

-- CreateIndex
CREATE INDEX "StudentMembershipProfile_tenantId_board_grade_idx" ON "StudentMembershipProfile"("tenantId", "board", "grade");

-- CreateIndex
CREATE INDEX "StudentMembershipProfile_tenantId_admissionNumber_idx" ON "StudentMembershipProfile"("tenantId", "admissionNumber");

-- CreateIndex
CREATE INDEX "StudentMembershipProfile_tenantId_rollNumber_idx" ON "StudentMembershipProfile"("tenantId", "rollNumber");

-- CreateIndex
CREATE INDEX "TeacherAssignment_tenantId_subjectId_idx" ON "TeacherAssignment"("tenantId", "subjectId");

-- CreateIndex
CREATE INDEX "TeacherAssignment_membershipId_idx" ON "TeacherAssignment"("membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherAssignment_membershipId_subjectId_key" ON "TeacherAssignment"("membershipId", "subjectId");

-- CreateIndex
CREATE INDEX "Classroom_tenantId_board_grade_idx" ON "Classroom"("tenantId", "board", "grade");

-- CreateIndex
CREATE UNIQUE INDEX "Classroom_tenantId_name_academicYear_key" ON "Classroom"("tenantId", "name", "academicYear");

-- CreateIndex
CREATE INDEX "ClassroomTeacher_membershipId_idx" ON "ClassroomTeacher"("membershipId");

-- CreateIndex
CREATE INDEX "ClassroomTeacher_tenantId_idx" ON "ClassroomTeacher"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "ClassroomTeacher_classroomId_membershipId_key" ON "ClassroomTeacher"("classroomId", "membershipId");

-- CreateIndex
CREATE INDEX "ClassroomEnrollment_membershipId_idx" ON "ClassroomEnrollment"("membershipId");

-- CreateIndex
CREATE INDEX "ClassroomEnrollment_tenantId_idx" ON "ClassroomEnrollment"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "ClassroomEnrollment_classroomId_membershipId_key" ON "ClassroomEnrollment"("classroomId", "membershipId");

-- CreateIndex
CREATE INDEX "TenantLoginIdentifier_userId_active_idx" ON "TenantLoginIdentifier"("userId", "active");

-- CreateIndex
CREATE INDEX "TenantLoginIdentifier_tenantId_type_idx" ON "TenantLoginIdentifier"("tenantId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "TenantLoginIdentifier_tenantId_identifierNormalized_key" ON "TenantLoginIdentifier"("tenantId", "identifierNormalized");

-- CreateIndex
CREATE INDEX "TenantAuditLog_tenantId_createdAt_idx" ON "TenantAuditLog"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "TenantAuditLog_actorUserId_createdAt_idx" ON "TenantAuditLog"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "TenantAuditLog_targetUserId_createdAt_idx" ON "TenantAuditLog"("targetUserId", "createdAt");

-- CreateIndex
CREATE INDEX "TenantAuditLog_action_createdAt_idx" ON "TenantAuditLog"("action", "createdAt");

-- CreateIndex
CREATE INDEX "ConfidenceBand_tenantId_studentId_board_grade_idx" ON "ConfidenceBand"("tenantId", "studentId", "board", "grade");

-- CreateIndex
CREATE UNIQUE INDEX "ConfidenceBand_tenantId_studentId_topicId_board_grade_key" ON "ConfidenceBand"("tenantId", "studentId", "topicId", "board", "grade");

-- CreateIndex
CREATE INDEX "CustomPaper_tenantId_teacherId_createdAt_idx" ON "CustomPaper"("tenantId", "teacherId", "createdAt");

-- CreateIndex
CREATE INDEX "CustomPaper_tenantId_contentHash_idx" ON "CustomPaper"("tenantId", "contentHash");

-- CreateIndex
CREATE INDEX "CustomPaper_tenantId_board_grade_idx" ON "CustomPaper"("tenantId", "board", "grade");

-- CreateIndex
CREATE INDEX "DailyStudyPlan_tenantId_studentId_idx" ON "DailyStudyPlan"("tenantId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "DailyStudyPlan_tenantId_studentId_dayKey_key" ON "DailyStudyPlan"("tenantId", "studentId", "dayKey");

-- CreateIndex
CREATE INDEX "GardenState_studentId_idx" ON "GardenState"("studentId");

-- CreateIndex
CREATE UNIQUE INDEX "GardenState_tenantId_studentId_key" ON "GardenState"("tenantId", "studentId");

-- CreateIndex
CREATE INDEX "Homework_tenantId_paperId_idx" ON "Homework"("tenantId", "paperId");

-- CreateIndex
CREATE INDEX "Homework_tenantId_studentId_idx" ON "Homework"("tenantId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "Homework_tenantId_paperId_studentId_key" ON "Homework"("tenantId", "paperId", "studentId");

-- CreateIndex
CREATE INDEX "Job_tenantId_studentId_idx" ON "Job"("tenantId", "studentId");

-- CreateIndex
CREATE INDEX "Job_tenantId_state_createdAt_idx" ON "Job"("tenantId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_tenantId_studentId_createdAt_idx" ON "Notification"("tenantId", "studentId", "createdAt");

-- CreateIndex
CREATE INDEX "PTMReport_tenantId_teacherId_idx" ON "PTMReport"("tenantId", "teacherId");

-- CreateIndex
CREATE INDEX "PTMReport_tenantId_studentId_idx" ON "PTMReport"("tenantId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "PTMReport_tenantId_studentId_teacherId_termStart_termEnd_key" ON "PTMReport"("tenantId", "studentId", "teacherId", "termStart", "termEnd");

-- CreateIndex
CREATE INDEX "Paper_visibility_board_grade_source_idx" ON "Paper"("visibility", "board", "grade", "source");

-- CreateIndex
CREATE INDEX "Paper_ownerTenantId_board_grade_source_idx" ON "Paper"("ownerTenantId", "board", "grade", "source");

-- CreateIndex
CREATE INDEX "PeerPair_tenantId_paperId_idx" ON "PeerPair"("tenantId", "paperId");

-- CreateIndex
CREATE INDEX "PeerPair_tenantId_paperId_status_idx" ON "PeerPair"("tenantId", "paperId", "status");

-- CreateIndex
CREATE INDEX "PracticeResult_tenantId_studentId_idx" ON "PracticeResult"("tenantId", "studentId");

-- CreateIndex
CREATE INDEX "PracticeResult_tenantId_studentId_questionId_idx" ON "PracticeResult"("tenantId", "studentId", "questionId");

-- CreateIndex
CREATE INDEX "Question_ownerTenantId_board_grade_idx" ON "Question"("ownerTenantId", "board", "grade");

-- CreateIndex
CREATE INDEX "Question_visibility_board_grade_idx" ON "Question"("visibility", "board", "grade");

-- CreateIndex
CREATE INDEX "QuestionReport_tenantId_status_createdAt_idx" ON "QuestionReport"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "QuestionReport_tenantId_studentId_idx" ON "QuestionReport"("tenantId", "studentId");

-- CreateIndex
CREATE INDEX "StudentPaper_tenantId_studentId_idx" ON "StudentPaper"("tenantId", "studentId");

-- CreateIndex
CREATE INDEX "StudentPaper_tenantId_studentId_paperId_status_idx" ON "StudentPaper"("tenantId", "studentId", "paperId", "status");

-- CreateIndex
CREATE INDEX "StudentScopePeriod_membershipId_startedAt_idx" ON "StudentScopePeriod"("membershipId", "startedAt");

-- CreateIndex
CREATE INDEX "StudentScopePeriod_membershipId_endedAt_idx" ON "StudentScopePeriod"("membershipId", "endedAt");

-- CreateIndex
CREATE INDEX "StudentScopePeriod_tenantId_idx" ON "StudentScopePeriod"("tenantId");

-- CreateIndex
CREATE INDEX "TaskCard_tenantId_studentId_dueDate_idx" ON "TaskCard"("tenantId", "studentId", "dueDate");

-- CreateIndex
CREATE INDEX "TaskCard_tenantId_studentId_currentBin_idx" ON "TaskCard"("tenantId", "studentId", "currentBin");

-- CreateIndex
CREATE UNIQUE INDEX "TaskCard_tenantId_studentId_questionId_key" ON "TaskCard"("tenantId", "studentId", "questionId");

-- CreateIndex
CREATE INDEX "User_platformRole_idx" ON "User"("platformRole");

-- CreateIndex
CREATE INDEX "User_credentialManagerTenantId_idx" ON "User"("credentialManagerTenantId");

-- CreateIndex
CREATE INDEX "WeeklySheet_tenantId_studentId_idx" ON "WeeklySheet"("tenantId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "WeeklySheet_tenantId_studentId_weekKey_key" ON "WeeklySheet"("tenantId", "studentId", "weekKey");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_credentialManagerTenantId_fkey" FOREIGN KEY ("credentialManagerTenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentScopePeriod" ADD CONSTRAINT "StudentScopePeriod_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentScopePeriod" ADD CONSTRAINT "StudentScopePeriod_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantDomain" ADD CONSTRAINT "TenantDomain_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantMembership" ADD CONSTRAINT "TenantMembership_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantMembership" ADD CONSTRAINT "TenantMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantMembership" ADD CONSTRAINT "TenantMembership_createdByMembershipId_fkey" FOREIGN KEY ("createdByMembershipId") REFERENCES "TenantMembership"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentMembershipProfile" ADD CONSTRAINT "StudentMembershipProfile_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherAssignment" ADD CONSTRAINT "TeacherAssignment_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherAssignment" ADD CONSTRAINT "TeacherAssignment_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Classroom" ADD CONSTRAINT "Classroom_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomTeacher" ADD CONSTRAINT "ClassroomTeacher_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomTeacher" ADD CONSTRAINT "ClassroomTeacher_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomEnrollment" ADD CONSTRAINT "ClassroomEnrollment_classroomId_fkey" FOREIGN KEY ("classroomId") REFERENCES "Classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomEnrollment" ADD CONSTRAINT "ClassroomEnrollment_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "TenantMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantLoginIdentifier" ADD CONSTRAINT "TenantLoginIdentifier_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantLoginIdentifier" ADD CONSTRAINT "TenantLoginIdentifier_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantAuditLog" ADD CONSTRAINT "TenantAuditLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantAuditLog" ADD CONSTRAINT "TenantAuditLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantAuditLog" ADD CONSTRAINT "TenantAuditLog_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantAuditLog" ADD CONSTRAINT "TenantAuditLog_actorMembershipId_fkey" FOREIGN KEY ("actorMembershipId") REFERENCES "TenantMembership"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Question" ADD CONSTRAINT "Question_ownerTenantId_fkey" FOREIGN KEY ("ownerTenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Paper" ADD CONSTRAINT "Paper_ownerTenantId_fkey" FOREIGN KEY ("ownerTenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPaper" ADD CONSTRAINT "StudentPaper_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskCard" ADD CONSTRAINT "TaskCard_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfidenceBand" ADD CONSTRAINT "ConfidenceBand_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PracticeResult" ADD CONSTRAINT "PracticeResult_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GardenState" ADD CONSTRAINT "GardenState_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyStudyPlan" ADD CONSTRAINT "DailyStudyPlan_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklySheet" ADD CONSTRAINT "WeeklySheet_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PeerPair" ADD CONSTRAINT "PeerPair_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Homework" ADD CONSTRAINT "Homework_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PTMReport" ADD CONSTRAINT "PTMReport_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomPaper" ADD CONSTRAINT "CustomPaper_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestionReport" ADD CONSTRAINT "QuestionReport_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ───────────────────────────────────────────────────────────────────────────
-- Things the Prisma schema language cannot express.
-- Precedent: 20260814140300_mvp_checks_and_gin_index.
-- ───────────────────────────────────────────────────────────────────────────

-- 1. Exactly one first-party tenant.
--
--    `FIRST_PARTY` identifies CWY's own B2C workspace, resolved by a single
--    seeded slug. A second one would make "the root domain's tenant" ambiguous,
--    and the resolver would silently pick whichever row sorted first. A partial
--    unique index is the only way to say "at most one row WHERE type = ..." —
--    a plain unique index on `type` would also forbid a second school.
CREATE UNIQUE INDEX "tenant_single_first_party_uq"
  ON "Tenant" ("type")
  WHERE "type" = 'FIRST_PARTY';

-- 2. Content visibility and ownership must agree.
--
--    A GLOBAL row with an owner would be returned by the global query AND leak
--    into one tenant's; a TENANT row without one belongs to nobody and is
--    invisible to every query written against either meaning. Both halves are
--    unreachable states, so the database refuses them rather than trusting
--    every future caller to set the pair consistently.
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

-- 3. A tenant-managed credential must name its managing tenant.
--
--    Without the manager, `mayTenantResetCredential()` has nothing to compare
--    against and no school can ever reset the account — a student locked out
--    with no owner able to help them. The reverse half stops a self-managed
--    account from retaining a school's reset authority after conversion, which
--    is the one thing conversion is supposed to remove.
ALTER TABLE "User"
  ADD CONSTRAINT "user_credential_manager_chk"
  CHECK (
    ("credentialMode" = 'TENANT_MANAGED' AND "credentialManagerTenantId" IS NOT NULL)
    OR ("credentialMode" = 'SELF_MANAGED' AND "credentialManagerTenantId" IS NULL)
  );

-- 4. At most one OPEN scope period per membership.
--
--    Carried over from 20260817040100_scope_period_backfill_and_guard, which
--    enforced this per STUDENT. Ownership moved to the membership: the same
--    person legitimately has one open period per workspace, and the old
--    per-student index would now reject the second one.
CREATE UNIQUE INDEX "student_scope_period_one_open_per_membership_uq"
  ON "StudentScopePeriod" ("membershipId")
  WHERE "endedAt" IS NULL;

-- 5. Roster numbers are unique WITHIN a tenant, ignoring the unnumbered.
--
--    Partial, because a plain unique index treats every NULL as distinct in
--    Postgres but the composite `(tenantId, NULL)` would still be indexed —
--    and more importantly a school may legitimately have many students with no
--    admission number yet. Admission number 1234 identifying different students
--    at two schools is the intended behaviour, which is why `tenantId` leads.
CREATE UNIQUE INDEX "student_profile_admission_number_uq"
  ON "StudentMembershipProfile" ("tenantId", "admissionNumber")
  WHERE "admissionNumber" IS NOT NULL;

CREATE UNIQUE INDEX "student_profile_roll_number_uq"
  ON "StudentMembershipProfile" ("tenantId", "rollNumber")
  WHERE "rollNumber" IS NOT NULL;

-- 6. Only ONE membership row may be the platform's reserved bootstrap identity.
--
--    `ensureBootstrapSuperAdmin()` reconciles it from the environment on every
--    API startup and fails startup if the configured email belongs to a
--    different user. This index is the database's half of that guarantee: two
--    bootstrap rows would make "the reserved identity" ambiguous.
CREATE UNIQUE INDEX "user_single_bootstrap_admin_uq"
  ON "User" ("isBootstrapAdmin")
  WHERE "isBootstrapAdmin" = true;

-- 7. MVP grade constraints for the new academic tables.
--    Redundant with the `Grade` enum, kept greppable per the PRD — same
--    reasoning as the Paper/Question/Subject constraints.
ALTER TABLE "StudentMembershipProfile"
  ADD CONSTRAINT "student_profile_grade_mvp_chk"
  CHECK ("grade" IN ('TEN', 'TWELVE'));

ALTER TABLE "Classroom"
  ADD CONSTRAINT "classroom_grade_mvp_chk"
  CHECK ("grade" IN ('TEN', 'TWELVE'));
