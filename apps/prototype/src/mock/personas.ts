/**
 * Who you can "be" in the prototype.
 *
 * There is no authentication here at all. A persona is a canned `AccountDTO` —
 * the exact shape `GET /me` returns in the product — held in localStorage. Every
 * route guard, shell and page in `apps/web` then behaves as it would for that
 * real person, because the account is the only thing they read.
 *
 * The menu offers the platform super admin at the root domain and the people
 * inside a school, which is the distinction the login menu draws. The B2C student
 * is not on it, but stays defined: it is who the email sign-in form signs you in
 * as, and who the mock API answers for before anyone has been chosen.
 */
import type { AccountDTO, MembershipSummaryDTO, UserProfileDTO } from '@cwy/config/contracts';

export const SCHOOL_SLUG = 'dps-rkp';
export const SCHOOL_NAME = 'Delhi Public School, R. K. Puram';

const CWY_TENANT = { id: 'tenant_cwy', slug: 'cwy', name: 'CWY', type: 'FIRST_PARTY' } as const;
const SCHOOL_TENANT = {
  id: 'tenant_dps',
  slug: SCHOOL_SLUG,
  name: SCHOOL_NAME,
  type: 'SCHOOL',
} as const;

export interface Persona {
  id: string;
  /** Menu label. */
  label: string;
  /** One line under the label, saying what this person sees. */
  blurb: string;
  /** Which workspace this persona signs into. Null is the root domain. */
  tenantSlug: string | null;
  account: AccountDTO;
  profile: UserProfileDTO;
}

function membership(
  p: Persona['account']['membership'],
  tenant: typeof CWY_TENANT | typeof SCHOOL_TENANT,
): MembershipSummaryDTO[] {
  return p
    ? [
        {
          membershipId: p.id,
          tenantId: tenant.id,
          tenantSlug: tenant.slug,
          tenantName: tenant.name,
          tenantType: tenant.type,
          role: p.role,
          status: p.status,
          board: p.board,
          grade: p.grade,
        },
      ]
    : [];
}

function profileFor(
  id: string,
  email: string | null,
  firstName: string,
  lastName: string,
  board: UserProfileDTO['board'],
  grade: UserProfileDTO['grade'],
): UserProfileDTO {
  return {
    id,
    email,
    firstName,
    lastName,
    board,
    grade,
    phone: '+91 98110 40404',
    parentEmail: email ? `parent.${email}` : null,
    onboardedAt: '2026-04-08T09:12:00.000Z',
    onboardingComplete: true,
    canEditName: true,
    canEditScope: true,
  };
}

function persona(args: {
  id: string;
  label: string;
  blurb: string;
  tenantSlug: string | null;
  userId: string;
  name: string;
  email: string | null;
  platformRole: AccountDTO['platformRole'];
  membership: AccountDTO['membership'];
}): Persona {
  const tenant = args.tenantSlug ? SCHOOL_TENANT : CWY_TENANT;
  const [firstName, ...rest] = args.name.split(' ');
  return {
    id: args.id,
    label: args.label,
    blurb: args.blurb,
    tenantSlug: args.tenantSlug,
    account: {
      id: args.userId,
      email: args.email,
      emailVerified: true,
      name: args.name,
      platformRole: args.platformRole,
      // A platform operator holds no membership anywhere — that is the point of
      // the role, and AuthGate has a branch for exactly this person.
      tenant: args.platformRole === 'USER' ? tenant : null,
      membership: args.membership,
      mustChangePassword: false,
      viaDevelopmentBypass: false,
      memberships: membership(args.membership, tenant),
    },
    profile: profileFor(
      args.userId,
      args.email,
      firstName,
      rest.join(' '),
      args.membership?.board ?? null,
      args.membership?.grade ?? null,
    ),
  };
}

export const PERSONAS: Persona[] = [
  persona({
    id: 'platform-admin',
    label: 'Platform super admin',
    blurb: 'Schools, platform staff, the curriculum tree',
    tenantSlug: null,
    userId: 'user_super_admin',
    name: 'Ajay Anandteertha',
    email: 'ops@cwy.education',
    platformRole: 'PLATFORM_SUPER_ADMIN',
    membership: null,
  }),
  persona({
    id: 'school-admin',
    label: 'School admin',
    blurb: 'Curriculum, staff, classrooms, roster, audit',
    tenantSlug: SCHOOL_SLUG,
    userId: 'user_school_admin',
    name: 'Rakesh Menon',
    email: 'principal@dpsrkp.edu.in',
    platformRole: 'USER',
    membership: {
      id: 'mem_school_admin',
      role: 'SCHOOL_ADMIN',
      status: 'ACTIVE',
      board: 'CBSE',
      grade: 'TEN',
      subjects: [],
    },
  }),
  persona({
    id: 'school-teacher',
    label: 'Class teacher · 10-A',
    blurb: 'Teaches Mathematics — but reads every subject in her own class',
    tenantSlug: SCHOOL_SLUG,
    userId: 'user_school_teacher',
    name: 'Priya Nair',
    email: 'priya.nair@dpsrkp.edu.in',
    platformRole: 'USER',
    membership: {
      id: 'mem_school_teacher',
      role: 'TEACHER',
      status: 'ACTIVE',
      board: 'CBSE',
      grade: 'TEN',
      subjects: ['Mathematics'],
    },
  }),
  // The other half of the scoping rule. Same role, same console, one subject:
  // what a teacher may read comes from the classroom, not from the role.
  persona({
    id: 'school-subject-teacher',
    label: 'Subject teacher · Science',
    blurb: 'Reads Science and nothing else — not the class teacher anywhere here',
    tenantSlug: SCHOOL_SLUG,
    userId: 'user_teacher_2',
    name: 'Sunil Kulkarni',
    email: 'sunil.k@dpsrkp.edu.in',
    platformRole: 'USER',
    membership: {
      id: 'mem_teacher_2',
      role: 'TEACHER',
      status: 'ACTIVE',
      board: 'CBSE',
      grade: 'TEN',
      subjects: ['Science'],
    },
  }),
  // The stage demo's teacher: uploads the History paper (`mock/demoPaper.ts`)
  // for 10-A, which the school student then sits.
  persona({
    id: 'school-sst-teacher',
    label: 'Subject teacher · Social Science',
    blurb: 'Sets Social Science papers for 10-A and 10-B',
    tenantSlug: SCHOOL_SLUG,
    userId: 'user_teacher_4',
    name: 'Harpreet Singh',
    email: 'harpreet.s@dpsrkp.edu.in',
    platformRole: 'USER',
    membership: {
      id: 'mem_teacher_4',
      role: 'TEACHER',
      status: 'ACTIVE',
      board: 'CBSE',
      grade: 'TEN',
      subjects: ['Social Science'],
    },
  }),
  persona({
    id: 'school-student',
    label: 'School student',
    blurb: 'A rostered student — homework and assigned papers',
    tenantSlug: SCHOOL_SLUG,
    userId: 'user_school_student',
    // A school-managed student has no reachable address; the product models that
    // as a null email, and several screens branch on it.
    // The roster is the authority on a rostered student's name — two tests
    // assert `Ishaan Nair` off it, and his own report header reads it.
    name: 'Ishaan Nair',
    email: null,
    platformRole: 'USER',
    membership: {
      id: 'mem_school_student',
      role: 'STUDENT',
      status: 'ACTIVE',
      board: 'CBSE',
      grade: 'TEN',
      subjects: [],
    },
  }),
];

/** Off the menu; see the header comment. */
export const B2C_STUDENT: Persona = persona({
  id: 'platform-student',
  label: 'CWY student',
  blurb: 'The B2C student app — garden, practice, tests',
  tenantSlug: null,
  userId: 'user_cwy_student',
  name: 'Aarav Sharma',
  email: 'aarav@example.com',
  platformRole: 'USER',
  membership: {
    id: 'mem_cwy_student',
    role: 'STUDENT',
    status: 'ACTIVE',
    board: 'CBSE',
    grade: 'TEN',
    subjects: [],
  },
});

const STORAGE_KEY = 'cwy_prototype_persona';

export function currentPersona(): Persona | null {
  try {
    const id = localStorage.getItem(STORAGE_KEY);
    return [...PERSONAS, B2C_STUDENT].find((p) => p.id === id) ?? null;
  } catch {
    return null;
  }
}

/**
 * Adopt a persona and land in its console.
 *
 * A HARD navigation, not a router push: `lib/tenant` resolves the workspace once
 * at module load, so entering (or leaving) a school URL has to reload the page —
 * exactly as it does in the product.
 */
export function adoptPersona(p: Persona, landingPath: string): void {
  localStorage.setItem(STORAGE_KEY, p.id);
  const base = p.tenantSlug ? `/school/${p.tenantSlug}` : '';
  window.location.assign(`${base}${landingPath}`);
}

export function clearPersona(): void {
  localStorage.removeItem(STORAGE_KEY);
}
