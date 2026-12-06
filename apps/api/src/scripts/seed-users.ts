import { prisma, type Board, type Grade, type MembershipRole } from '@cwy/db';
import {
  FIRST_PARTY_TENANT_SLUG,
  isProduction,
  logger,
  normalizeLoginIdentifier,
} from '@cwy/config';
import { ensureFirstPartyTenant } from '@cwy/core';
import { auth } from '../auth';

interface DevMembership {
  tenantSlug: string;
  role: MembershipRole;
  board?: Board;
  grade?: Grade;
  subjects?: string[];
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

async function ensureTenants(): Promise<void> {
  await ensureFirstPartyTenant();

  await prisma.tenant.upsert({
    where: { slug: SCHOOL_SLUG },
    create: {
      slug: SCHOOL_SLUG,
      name: 'Delhi Public School, R.K. Puram',
      type: 'SCHOOL',
      status: 'ACTIVE',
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
