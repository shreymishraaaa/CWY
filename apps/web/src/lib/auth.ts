import type {
  AccountDTO,
  Board,
  Grade,
  LoginSurface,
  MembershipRole,
  PlatformRole,
} from '@cwy/config/contracts';
import { MEMBERSHIP_ROLE_LABEL, PLATFORM_ROLE_LABEL, gradeLabel } from '@cwy/config/contracts';

export interface Claims {
  sub: string;
  role: MembershipRole | null;
  platformRole: PlatformRole;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  board: Board | null;
  grade: Grade | null;
  subjects: string[];
  tenantSlug: string | null;
  tenantName: string | null;
  mustChangePassword: boolean;
  viaDevelopmentBypass: boolean;
  memberships: AccountDTO['memberships'];
}

let cached: Claims | null = null;

export function claimsFromAccount(account: AccountDTO | null): Claims | null {
  return account
    ? {
        sub: account.id,
        role: account.membership?.role ?? null,
        platformRole: account.platformRole,
        email: account.email,
        emailVerified: account.emailVerified,
        name: account.name,
        board: account.membership?.board ?? null,
        grade: account.membership?.grade ?? null,
        subjects: account.membership?.subjects ?? [],
        tenantSlug: account.tenant?.slug ?? null,
        tenantName: account.tenant?.name ?? null,
        mustChangePassword: account.mustChangePassword,
        viaDevelopmentBypass: account.viaDevelopmentBypass,
        memberships: account.memberships,
      }
    : null;
}

export function setAccount(account: AccountDTO | null): void {
  cached = claimsFromAccount(account);
}

export function clearAccount(): void {
  cached = null;
}

export function decodeClaims(): Claims | null {
  return cached;
}

export function boardGradeLabel(claims: Claims | null): string {
  if (!claims?.board || !claims.grade) return '';
  return `${claims.board} · Class ${gradeLabel(claims.grade)}`;
}

export function roleLabel(claims: Claims | null): string {
  if (!claims) return '';
  if (claims.platformRole !== 'USER') return PLATFORM_ROLE_LABEL[claims.platformRole];
  return claims.role ? MEMBERSHIP_ROLE_LABEL[claims.role] : 'No access';
}

export function workspaceLabel(claims: Claims | null): string {
  if (!claims?.tenantName) return '';
  return claims.tenantSlug === 'cwy' ? '' : claims.tenantName;
}

export function surfaceForRole(
  platformRole: PlatformRole,
  role: MembershipRole | null | undefined,
): LoginSurface {
  if (platformRole !== 'USER') return 'ADMIN';
  if (role === 'SCHOOL_ADMIN') return 'ADMIN';
  if (role === 'TEACHER' || role === 'COUNSELLOR') return 'TEACHER';
  return 'STUDENT';
}

const SURFACE_HOME: Record<LoginSurface, string> = {
  STUDENT: '/today',
  TEACHER: '/teacher',
  ADMIN: '/admin',
};

export function surfaceHome(surface: LoginSurface): string {
  return SURFACE_HOME[surface];
}

export function landingPathFor(claims: Claims | null): string {
  if (!claims) return SURFACE_HOME.STUDENT;
  return SURFACE_HOME[surfaceForRole(claims.platformRole, claims.role)];
}

export function landingPathForAccount(account: AccountDTO | null | undefined): string {
  if (!account) return SURFACE_HOME.STUDENT;
  return SURFACE_HOME[surfaceForRole(account.platformRole, account.membership?.role)];
}
