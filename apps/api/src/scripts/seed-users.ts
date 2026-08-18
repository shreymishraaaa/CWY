/**
 * Development accounts, across both tenancy shapes.
 *
 * These go through `auth.api.signUpEmail()` — the real Better Auth signup path —
 * rather than being inserted directly, so credentials hash exactly as they do in
 * production and the matching `Account` row is created correctly. Inserting a
 * `User` by hand produces a row that can never sign in.
 *
 * Seeds two workspaces on purpose, because most tenancy bugs are invisible with
 * only one:
 *
 *   cwy         the first-party B2C tenant (root domain)
 *   dps-rkp     a school tenant, reachable at /school/dps-rkp
 *
 * and gives the same person a membership in both, so "the same student in two
 * workspaces" — the case every unique key had to be widened for — is exercised
 * by simply logging in.
 *
 * Idempotent: an existing email is left alone apart from re-asserting the
 * application columns and memberships, which is what lets the content seed
 * resolve the dev teacher.
 *
 * Not for production. Refuses to run there.
 */
import { prisma, type Board, type Grade, type MembershipRole } from '@cwy/db';
import {
  FIRST_PARTY_TENANT_SLUG,
  isProduction,
  logger,
  normalizeLoginIdentifier,
} from '@cwy/config';
import { auth } from '../auth';

interface DevMembership {
  tenantSlug: string;
  role: MembershipRole;
  board?: Board;
  grade?: Grade;
  subjects?: string[];
  /** School-local login id. Present only for the school tenant's students. */
  loginId?: string;
  admissionNumber?: string;
}

interface DevAccount {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  memberships: DevMembership[];
}

const DEV_PASSWORD = 'cwy-dev-password';
const SCHOOL_SLUG = 'dps-rkp';

const ACCOUNTS: DevAccount[] = [
  {
    email: 'student@cwy.local',
    password: DEV_PASSWORD,
    firstName: 'Dev',
    lastName: 'Student',
    memberships: [
      { tenantSlug: FIRST_PARTY_TENANT_SLUG, role: 'STUDENT', board: 'CBSE', grade: 'TEN' },
    ],
  },
  {
    email: 'teacher@cwy.local',
    password: DEV_PASSWORD,
    firstName: 'Dev',
    lastName: 'Teacher',
    memberships: [
      // Canonical Subject.name — teacher scoping resolves these against Subject
      // rows, so a raw slug here would lock the teacher out of their content.
      { tenantSlug: FIRST_PARTY_TENANT_SLUG, role: 'TEACHER', subjects: ['Mathematics'] },
    ],
  },
  {
    email: 'schooladmin@cwy.local',
    password: DEV_PASSWORD,
    firstName: 'Dev',
    lastName: 'SchoolAdmin',
    memberships: [{ tenantSlug: SCHOOL_SLUG, role: 'SCHOOL_ADMIN' }],
  },
  {
    email: 'schoolteacher@cwy.local',
    password: DEV_PASSWORD,
    firstName: 'Dev',
    lastName: 'SchoolTeacher',
    memberships: [{ tenantSlug: SCHOOL_SLUG, role: 'TEACHER', subjects: ['Mathematics'] }],
  },
  {
    // The interesting one: the SAME person in two workspaces, in two different
    // cohorts. Every widened unique key exists because of this account.
    email: 'dual@cwy.local',
    password: DEV_PASSWORD,
    firstName: 'Dev',
    lastName: 'Dual',
    memberships: [
      { tenantSlug: FIRST_PARTY_TENANT_SLUG, role: 'STUDENT', board: 'ICSE', grade: 'TEN' },
      {
        tenantSlug: SCHOOL_SLUG,
        role: 'STUDENT',
        board: 'CBSE',
        grade: 'TWELVE',
        loginId: '1234',
        admissionNumber: '1234',
      },
    ],
  },
];

/** The two workspaces every dev environment gets. */
async function ensureTenants(): Promise<void> {
  await prisma.tenant.upsert({
    where: { slug: FIRST_PARTY_TENANT_SLUG },
    create: {
      slug: FIRST_PARTY_TENANT_SLUG,
      name: 'Compete With Yourself',
      type: 'FIRST_PARTY',
      status: 'ACTIVE',
      // B2C sign-up is public at the root domain.
      signupPolicy: 'OPEN_APPROVAL',
    },
    update: {},
  });

  await prisma.tenant.upsert({
    where: { slug: SCHOOL_SLUG },
    create: {
      slug: SCHOOL_SLUG,
      name: 'Delhi Public School, R.K. Puram',
      type: 'SCHOOL',
      status: 'ACTIVE',
      // Sign-in only. Staff create every account — the safe default, and the one
      // a school that has not thought about it should get.
      signupPolicy: 'CLOSED',
      teachersMayCreateStudents: true,
      teachersMayResetStudents: true,
    },
    update: {},
  });
}

async function ensureAccount(account: DevAccount): Promise<void> {
  const existing = await prisma.user.findUnique({
    where: { email: account.email },
    select: { id: true },
  });

  if (!existing) {
    await auth.api.signUpEmail({
      body: {
        email: account.email,
        password: account.password,
        name: `${account.firstName} ${account.lastName}`,
        firstName: account.firstName,
        lastName: account.lastName,
      },
    });
  }

  // Fields marked `input: false` in the Better Auth config cannot come through
  // signup, so they are written here. Dev accounts are pre-verified — nobody
  // should have to click a link in a logged email to use their local
  // environment.
  const user = await prisma.user.update({
    where: { email: account.email },
    data: {
      emailVerified: true,
      firstName: account.firstName,
      lastName: account.lastName,
      onboardedAt: new Date(),
    },
  });

  for (const spec of account.memberships) {
    const tenant = await prisma.tenant.findUniqueOrThrow({
      where: { slug: spec.tenantSlug },
      select: { id: true },
    });

    const membership = await prisma.tenantMembership.upsert({
      where: { tenantId_userId: { tenantId: tenant.id, userId: user.id } },
      create: { tenantId: tenant.id, userId: user.id, role: spec.role, status: 'ACTIVE' },
      update: { role: spec.role, status: 'ACTIVE' },
    });

    if (spec.role === 'STUDENT' && spec.board && spec.grade) {
      await prisma.studentMembershipProfile.upsert({
        where: { membershipId: membership.id },
        create: {
          membershipId: membership.id,
          tenantId: tenant.id,
          board: spec.board,
          grade: spec.grade,
          admissionNumber: spec.admissionNumber ?? null,
        },
        update: { board: spec.board, grade: spec.grade },
      });

      // One open scope period per membership, guarded by a partial unique index.
      const open = await prisma.studentScopePeriod.findFirst({
        where: { membershipId: membership.id, endedAt: null },
        select: { id: true },
      });
      if (!open) {
        await prisma.studentScopePeriod.create({
          data: {
            tenantId: tenant.id,
            membershipId: membership.id,
            board: spec.board,
            grade: spec.grade,
            reason: 'ONBOARDING',
          },
        });
      }
    }

    for (const subjectName of spec.subjects ?? []) {
      // A teacher is assigned per Subject row, and Subject is unique per
      // (name, board, grade) — so one subject NAME is several rows. Assign all
      // of them, or the teacher is scoped to whichever cohort happened to be
      // found first.
      const subjects = await prisma.subject.findMany({
        where: { name: subjectName },
        select: { id: true },
      });
      for (const subject of subjects) {
        await prisma.teacherAssignment.upsert({
          where: { membershipId_subjectId: { membershipId: membership.id, subjectId: subject.id } },
          create: { membershipId: membership.id, tenantId: tenant.id, subjectId: subject.id },
          update: {},
        });
      }
    }

    // The school-local login identifier: what the student actually types.
    if (spec.loginId) {
      const normalized = normalizeLoginIdentifier(spec.loginId);
      if (normalized) {
        await prisma.tenantLoginIdentifier.upsert({
          where: {
            tenantId_identifierNormalized: {
              tenantId: tenant.id,
              identifierNormalized: normalized,
            },
          },
          create: {
            tenantId: tenant.id,
            userId: user.id,
            type: 'ADMISSION_NUMBER',
            identifierNormalized: normalized,
            displayIdentifier: spec.loginId,
          },
          update: { userId: user.id, active: true },
        });
      }
    }
  }

  logger.info(existing ? 'Dev account refreshed' : 'Dev account created', {
    email: account.email,
    memberships: account.memberships.map((m) => `${m.tenantSlug}:${m.role}`),
  });
}

async function main(): Promise<void> {
  if (isProduction) {
    throw new Error('seed:users creates known-password accounts and must not run in production.');
  }

  await ensureTenants();
  for (const account of ACCOUNTS) {
    await ensureAccount(account);
  }

  console.log('\nDev accounts ready (password for all: %s)\n', DEV_PASSWORD);
  for (const account of ACCOUNTS) {
    const where = account.memberships.map((m) => `${m.tenantSlug}:${m.role}`).join(', ');
    console.log(`  ${account.email.padEnd(28)} ${where}`);
  }
  console.log('\n  School student login:  /school/%s  ->  1234 / %s', SCHOOL_SLUG, DEV_PASSWORD);
  console.log('');
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (err) => {
    console.error('seed:users failed:', err);
    await prisma.$disconnect();
    process.exit(1);
  });
