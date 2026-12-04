import {
  FIRST_PARTY_TENANT_SLUG,
  tenantSlugFromHostname,
  type LoginSurface,
} from '@cwy/config/contracts';

export interface TenantContext {
  slug: string | null;
  basename: string;
  surface: LoginSurface;
}

const SCHOOL_PATH = /^\/school\/([a-z0-9][a-z0-9-]{0,61}[a-z0-9])(?=\/|$)/;

export function surfaceForPath(path: string): LoginSurface {
  if (path === '/admin' || path.startsWith('/admin/')) return 'ADMIN';
  if (path === '/teacher' || path.startsWith('/teacher/')) return 'TEACHER';
  return 'STUDENT';
}

export const LOGIN_PATH: Record<LoginSurface, string> = {
  STUDENT: '/login',
  TEACHER: '/staff',
  ADMIN: '/staff',
};

export type LoginBox = 'STUDENT' | 'STAFF';

const PRIMARY_HOST = import.meta.env.VITE_PRIMARY_HOST?.trim().toLowerCase() ?? '';

function slugFromHostname(hostname: string): string | null {
  return tenantSlugFromHostname(hostname, PRIMARY_HOST);
}

function resolve(): TenantContext {
  const { pathname, hostname } = window.location;

  const pathMatch = SCHOOL_PATH.exec(pathname);
  const pathSlug = pathMatch?.[1] ?? null;
  const hostSlug = slugFromHostname(hostname);

  const rest = pathSlug ? pathname.slice(pathMatch![0].length) : pathname;
  const surface = surfaceForPath(rest);

  const slug = pathSlug ?? hostSlug;

  return {
    slug,
    basename: pathSlug ? `/school/${pathSlug}` : '/',
    surface,
  };
}

export const tenant: TenantContext = resolve();

export const isFirstParty = tenant.slug === null || tenant.slug === FIRST_PARTY_TENANT_SLUG;

export function tenantPath(path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return tenant.basename === '/' ? clean : `${tenant.basename}${clean}`;
}

export function currentSurface(): LoginSurface {
  const path = window.location.pathname;
  const rest = tenant.basename === '/' ? path : path.slice(tenant.basename.length);
  return surfaceForPath(rest);
}

const SUPPORT_PATH = /^\/admin\/schools\/([a-z0-9][a-z0-9-]{0,61}[a-z0-9])(?=\/|$)/;

export function supportSchoolSlug(): string | null {
  if (tenant.slug) return null;
  return SUPPORT_PATH.exec(window.location.pathname)?.[1] ?? null;
}

export function pathInTenant(slug: string | null, path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return slug && slug !== FIRST_PARTY_TENANT_SLUG ? `/school/${slug}${clean}` : clean;
}
