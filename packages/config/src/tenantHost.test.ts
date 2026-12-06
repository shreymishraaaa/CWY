import { describe, expect, it } from 'vitest';
import {
  FIRST_PARTY_TENANT_SLUG,
  isValidTenantSlug,
  isWellFormedTenantSlug,
  tenantSlugFromHostname,
} from './constants';

function apiSlug(hostname: string, primaryHost: string, apiHostname: string): string | null {
  if (hostname === apiHostname) return null;
  return tenantSlugFromHostname(hostname, primaryHost);
}

describe('tenantSlugFromHostname', () => {
  describe('staging: web on cwy.getidev.in, API on api.cwy.getidev.in', () => {
    const primary = 'cwy.getidev.in';
    const api = 'api.cwy.getidev.in';

    it('does not read a three-label root domain as a subdomain', () => {
      expect(tenantSlugFromHostname('cwy.getidev.in', primary)).toBeNull();
    });

    it("does not read the API's own host as a tenant", () => {
      expect(apiSlug(api, primary, api)).toBeNull();
    });

    it('resolves a real school subdomain', () => {
      expect(apiSlug('dps-rkp.cwy.getidev.in', primary, api)).toBe('dps-rkp');
    });

    it.each(['www.cwy.getidev.in', 'app.cwy.getidev.in', 'a.b.cwy.getidev.in', 'evil.com'])(
      'yields no tenant for %s',
      (hostname) => {
        expect(apiSlug(hostname, primary, api)).toBeNull();
      },
    );
  });

  describe('production: web on cwyglobal.com, API on api.cwyglobal.com', () => {
    const primary = 'cwyglobal.com';
    const api = 'api.cwyglobal.com';

    it.each([
      ['cwyglobal.com', null],
      ['www.cwyglobal.com', null],
      ['api.cwyglobal.com', null],
      ['dps.cwyglobal.com', 'dps'],
    ])('%s → %s', (hostname, expected) => {
      expect(apiSlug(hostname as string, primary, api)).toBe(expected);
    });
  });

  describe('local development', () => {
    it('yields no tenant for localhost', () => {
      expect(apiSlug('localhost', 'localhost', 'localhost')).toBeNull();
    });

    it('still resolves a subdomain of localhost', () => {
      expect(apiSlug('dps.localhost', 'localhost', 'localhost')).toBe('dps');
    });
  });

  it('is inert when no primary host is configured', () => {
    expect(tenantSlugFromHostname('dps.cwy.getidev.in', '')).toBeNull();
    expect(tenantSlugFromHostname('cwy.getidev.in', '')).toBeNull();
  });

  it('ignores a label that could never be a slug', () => {
    expect(tenantSlugFromHostname('not--a--slug.cwyglobal.com', 'cwyglobal.com')).toBeNull();
  });
});

describe('slug predicates', () => {
  it('accepts the first-party slug for LOOKUP but not for a new claim', () => {
    expect(isWellFormedTenantSlug(FIRST_PARTY_TENANT_SLUG)).toBe(true);
    expect(isValidTenantSlug(FIRST_PARTY_TENANT_SLUG)).toBe(false);
  });

  it.each(['admin', 'api', 'www', 'school'])('reserves %s against a new claim only', (slug) => {
    expect(isWellFormedTenantSlug(slug)).toBe(true);
    expect(isValidTenantSlug(slug)).toBe(false);
  });

  it.each(['UPPER', 'has space', '-lead', 'trail-', 'a--b', ''])(
    'rejects the malformed slug %j everywhere',
    (slug) => {
      expect(isWellFormedTenantSlug(slug)).toBe(false);
      expect(isValidTenantSlug(slug)).toBe(false);
    },
  );
});
