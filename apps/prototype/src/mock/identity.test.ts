/**
 * `GET /me` answers for the workspace in the URL, not the persona's home one.
 *
 * The console a person lands in is chosen from the membership `/me` reports, so
 * a mock that always reported the home membership let a school admin type
 * `/admin` at the root and be served every school on the platform.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountDTO } from '@cwy/config/contracts';
import { resolve, setUrlWorkspace } from '~/mock/handlers';
import { SCHOOL_SLUG } from '~/mock/personas';

function signInAs(personaId: string) {
  const store = new Map([['cwy_prototype_persona', personaId]]);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
}

function getMe(): AccountDTO {
  const match = resolve('GET', '/me')!;
  return match.handler(match.ctx) as AccountDTO;
}

describe('GET /me', () => {
  beforeEach(() => signInAs('school-admin'));
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the membership in the workspace the person belongs to', () => {
    setUrlWorkspace(SCHOOL_SLUG);
    expect(getMe().membership?.role).toBe('SCHOOL_ADMIN');
  });

  it('reports no membership at the root, so a school admin never reaches the platform console', () => {
    setUrlWorkspace(null);
    const account = getMe();
    expect(account.membership).toBeNull();
    expect(account.tenant?.slug).toBe('cwy');
    // …while still saying where they DO belong, which is what the chooser lists.
    expect(account.memberships.map((m) => m.tenantSlug)).toEqual([SCHOOL_SLUG]);
  });

  it('reports no membership in a different school', () => {
    signInAs('school-teacher');
    setUrlWorkspace('nps-indiranagar');
    const account = getMe();
    expect(account.membership).toBeNull();
    expect(account.tenant?.slug).toBe('nps-indiranagar');
  });
});
