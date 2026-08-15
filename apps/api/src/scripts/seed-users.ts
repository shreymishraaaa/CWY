/**
 * Development accounts.
 *
 * These go through `auth.api.signUpEmail()` — the real Better Auth signup path —
 * rather than being inserted directly, so credentials hash exactly as they do in
 * production and the matching `Account` row is created correctly. Inserting a
 * `User` by hand produces a row that can never sign in.
 *
 * Idempotent: an existing email is left alone apart from re-asserting the
 * application columns (role, board/grade/school, teacher subject), which is what
 * lets the content seed resolve the dev teacher.
 *
 * Not for production. Refuses to run there.
 */
import { prisma, type Board, type Grade, type Role } from '@cwy/db';
import { isProduction, logger, slugifySchool } from '@cwy/config';
import { auth } from '../auth';

interface DevAccount {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  role: Role;
  board?: Board;
  grade?: Grade;
  school?: string;
  teacherSubject?: string;
}

const DEV_PASSWORD = 'cwy-dev-password';

const ACCOUNTS: DevAccount[] = [
  {
    email: 'student@cwy.local',
    password: DEV_PASSWORD,
    firstName: 'Dev',
    lastName: 'Student',
    role: 'STUDENT',
    board: 'CBSE',
    grade: 'TEN',
    school: 'CWY Dev School',
  },
  {
    email: 'teacher@cwy.local',
    password: DEV_PASSWORD,
    firstName: 'Dev',
    lastName: 'Teacher',
    role: 'TEACHER',
    // Canonical Subject.name — the teacher scoping lookup resolves this against
    // Subject rows, so a raw slug here would lock the teacher out of content.
    teacherSubject: 'Mathematics',
    school: 'CWY Dev School',
  },
  {
    email: 'admin@cwy.local',
    password: DEV_PASSWORD,
    firstName: 'Dev',
    lastName: 'Admin',
    role: 'ADMIN',
  },
];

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
  // signup, and role must never be self-assignable, so they are written here.
  // Dev accounts are also pre-verified — nobody should have to click a link in a
  // logged email to use their local environment.
  await prisma.user.update({
    where: { email: account.email },
    data: {
      role: account.role,
      emailVerified: true,
      firstName: account.firstName,
      lastName: account.lastName,
      board: account.board ?? null,
      grade: account.grade ?? null,
      school: slugifySchool(account.school),
      teacherSubject: account.teacherSubject ?? null,
      onboardedAt: new Date(),
    },
  });

  logger.info(existing ? 'Dev account refreshed' : 'Dev account created', {
    email: account.email,
    role: account.role,
  });
}

async function main(): Promise<void> {
  if (isProduction) {
    throw new Error('seed:users creates known-password accounts and must not run in production.');
  }

  for (const account of ACCOUNTS) {
    await ensureAccount(account);
  }

  console.log('\nDev accounts ready (password for all three: %s)\n', DEV_PASSWORD);
  for (const account of ACCOUNTS) {
    console.log(`  ${account.role.padEnd(8)} ${account.email}`);
  }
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
