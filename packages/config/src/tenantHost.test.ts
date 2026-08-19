/**
 * The host → tenant-slug rule, pinned against the deployments that use it.
 *
 * This function is shared by the API's tenant middleware and the browser, and
 * they must agree exactly: the client sends the slug it derives as a hint
 * header, and the API rejects a request whose host and header disagree. When
 * the two had separate implementations they gave different answers for
 * `cwy.getidev.in` and every root-domain login surface broke, which is what
 * these cases exist to keep from recurring.
 */
import { describe, expect, it } from 'vitest';
import {
  FIRST_PARTY_TENANT_SLUG,
  isValidTenantSlug,
  isWellFormedTenantSlug,
  tenantSlugFromHostname,
} from './constants';

/** What the API applies on top: its own origin is never a tenant. */
function apiSlug(hostname: string, primaryHost: string, apiHostname: string): string | null {
  if (hostname === apiHostname) return null;
  return tenantSlugFromHostname(hostname, primaryHost);
}

describe('tenantSlugFromHostname', () => {
  describe('staging: web on cwy.getidev.in, API on api.cwy.getidev.in', () => {
    // Both derived from env rather than configured: PRIMARY_HOST defaults to
    // WEB_ORIGIN's hostname, and the API's own host comes from BETTER_AUTH_URL.
    const primary = 'cwy.getidev.in';
    const api = 'api.cwy.getidev.in';

    it('does not read a three-label root domain as a subdomain', () => {
      // The original bug: label-counting made this the tenant "cwy".
      expect(tenantSlugFromHostname('cwy.getidev.in', primary)).toBeNull();
    });

    it('does not read the API\'s own host as a tenant', () => {
      // Without the exclusion this is the tenant "api": a 404 on the root
      // domain and a 400 conflict wherever the client also sends a hint.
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
    // PRIMARY_HOST derives from WEB_ORIGIN (http://localhost:3000), and the API
    // host from BETTER_AUTH_URL (http://localhost:4000) — the same hostname,
    // which is why the split-origin bug never showed up locally.
    it('yields no tenant for localhost', () => {
      expect(apiSlug('localhost', 'localhost', 'localhost')).toBeNull();
    });

    it('still resolves a subdomain of localhost', () => {
      expect(apiSlug('dps.localhost', 'localhost', 'localhost')).toBe('dps');
    });
  });

  it('is inert when no primary host is configured', () => {
    // The web ships this way today: no VITE_PRIMARY_HOST, so the hostname never
    // produces a hint and the /school/:slug path form is the only route in.
    expect(tenantSlugFromHostname('dps.cwy.getidev.in', '')).toBeNull();
    expect(tenantSlugFromHostname('cwy.getidev.in', '')).toBeNull();
  });

  it('ignores a label that could never be a slug', () => {
    // Noise must fall through to the path form rather than 404 as a bad hint.
    expect(tenantSlugFromHostname('not--a--slug.cwyglobal.com', 'cwyglobal.com')).toBeNull();
  });
});

describe('slug predicates', () => {
  it('accepts the first-party slug for LOOKUP but not for a new claim', () => {
    // The bug that took every root-domain surface down: `GET /tenant?slug=cwy`
    // was validated with the assignment rule, so the reserved list 404ed the
    // one workspace that legitimately owns that slug.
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
