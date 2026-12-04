export type Board = string;
export type Grade = string;

export const LEVEL_CODE_RE = /^[A-Z][A-Z0-9_]{0,23}$/;

export const SEED_BOARDS = ['ICSE', 'CBSE'] as const;
export const SEED_GRADES = ['TEN', 'TWELVE'] as const;

export const BIN_COLORS = ['GREEN', 'PURPLE', 'BLUE', 'ORANGE', 'PINK'] as const;
export type BinColor = (typeof BIN_COLORS)[number];

export const PLATFORM_ROLES = ['USER', 'PLATFORM_ADMIN', 'PLATFORM_SUPER_ADMIN'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const MEMBERSHIP_ROLES = ['SCHOOL_ADMIN', 'COUNSELLOR', 'TEACHER', 'STUDENT'] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

export const MEMBERSHIP_STATUSES = ['INVITED', 'ACTIVE', 'SUSPENDED', 'LEFT'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const TENANT_TYPES = ['FIRST_PARTY', 'SCHOOL'] as const;
export type TenantType = (typeof TENANT_TYPES)[number];

export const TENANT_STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const PASSWORD_MIN_LENGTH = 12;

export const CREDENTIAL_MODES = ['SELF_MANAGED', 'TENANT_MANAGED'] as const;
export type CredentialMode = (typeof CREDENTIAL_MODES)[number];

export const SIGNUP_POLICIES = [
  'CLOSED',
  'ROSTER_ACTIVATION',
  'INVITE_CODE',
  'OPEN_APPROVAL',
] as const;
export type SignupPolicy = (typeof SIGNUP_POLICIES)[number];

export const LOGIN_IDENTIFIER_TYPES = [
  'EMAIL',
  'USERNAME',
  'ADMISSION_NUMBER',
  'ROLL_NUMBER',
] as const;
export type LoginIdentifierType = (typeof LOGIN_IDENTIFIER_TYPES)[number];

export const LOGIN_SURFACES = ['STUDENT', 'TEACHER', 'ADMIN'] as const;
export type LoginSurface = (typeof LOGIN_SURFACES)[number];

export const MEMBERSHIP_ROLE_LABEL: Record<MembershipRole, string> = {
  SCHOOL_ADMIN: 'School admin',
  COUNSELLOR: 'Counsellor',
  TEACHER: 'Teacher',
  STUDENT: 'Student',
};

export const PLATFORM_ROLE_LABEL: Record<PlatformRole, string> = {
  USER: 'User',
  PLATFORM_ADMIN: 'Platform admin',
  PLATFORM_SUPER_ADMIN: 'Super admin',
};

export const FIRST_PARTY_TENANT_SLUG = 'cwy';

export const RESERVED_TENANT_SLUGS: readonly string[] = [
  FIRST_PARTY_TENANT_SLUG,
  'admin',
  'api',
  'app',
  'auth',
  'login',
  'signup',
  'school',
  'teacher',
  'student',
  'www',
  'mail',
  'static',
  'assets',
  'support',
  'help',
  'status',
];

export const TENANT_HINT_HEADER = 'x-cwy-tenant-slug';

export const INTERNAL_EMAIL_DOMAIN = 'students.cwy.invalid';

export function isInternalEmail(email: string | null | undefined): boolean {
  return !!email && email.toLowerCase().endsWith(`@${INTERNAL_EMAIL_DOMAIN}`);
}

const LEGACY_GRADE_NUMBER: Readonly<Record<string, string>> = { TEN: '10', TWELVE: '12' };

export function gradeLabel(grade: Grade): string {
  const legacy = LEGACY_GRADE_NUMBER[grade];
  if (legacy) return legacy;
  const numbered = /^G(\d{1,2})$/.exec(grade);
  return numbered ? String(Number(numbered[1])) : grade.toLowerCase();
}

export function slugifyTenantName(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug.slice(0, 63) : null;
}

export function isWellFormedTenantSlug(slug: string): boolean {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/.test(slug)) return false;
  return !slug.includes('--');
}

export function tenantSlugFromHostname(hostname: string, primaryHost: string): string | null {
  const primary = primaryHost.trim().toLowerCase();
  if (!primary) return null;

  const host = hostname.trim().toLowerCase();
  if (host === primary || host === `www.${primary}`) return null;
  if (!host.endsWith(`.${primary}`)) return null;

  const label = host.slice(0, -(primary.length + 1));
  if (label.includes('.')) return null;
  if (label === 'www' || label === 'app') return null;

  return isWellFormedTenantSlug(label) ? label : null;
}

export function isValidTenantSlug(slug: string): boolean {
  if (!isWellFormedTenantSlug(slug)) return false;
  return !RESERVED_TENANT_SLUGS.includes(slug);
}

export function normalizeLoginIdentifier(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .normalize('NFKC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  return cleaned.length > 0 ? cleaned.slice(0, 128) : null;
}

export function classifyLoginIdentifier(raw: string): LoginIdentifierType {
  if (raw.includes('@')) return 'EMAIL';
  if (/^[0-9]+$/.test(raw.trim())) return 'ADMISSION_NUMBER';
  return 'USERNAME';
}

export const IST_TIMEZONE = 'Asia/Kolkata';

export function istDayKey(at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

export function istDayNumber(at: Date = new Date()): number {
  const [year, month, day] = istDayKey(at).split('-').map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

export function isoWeekKey(at: Date = new Date()): string {
  const date = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  const dayOfWeek = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayOfWeek);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
