import { describe, expect, it } from 'vitest';
import {
  PARTNER_ACTION_ROLE_POLICY,
  checkPartnerScopePolicy,
  isValidPartnerIdempotencyKey,
  mapExternalRoleToCarAiRole,
  resolveEffectivePartnerRole,
  validatePartnerRedirectUrl,
} from '../partnerIntegration';

describe('partnerIntegration security & contract helpers', () => {
  describe('validatePartnerRedirectUrl', () => {
    const fallback = 'https://carintelligence.co.uk/trade/dashboard';

    it('returns fallback URL when redirect URL is omitted or blank', () => {
      expect(validatePartnerRedirectUrl(undefined, [], fallback)).toEqual({
        ok: true,
        url: fallback,
      });
      expect(validatePartnerRedirectUrl('   ', [], fallback)).toEqual({
        ok: true,
        url: fallback,
      });
    });

    it('blocks custom redirects when partner has no allowed_redirect_origins', () => {
      const res = validatePartnerRedirectUrl('https://app.dealshield.co.uk/billing', [], fallback);
      expect(res.ok).toBe(false);
    });

    it('blocks non-HTTPS redirect URLs for remote hosts', () => {
      const res = validatePartnerRedirectUrl(
        'http://app.dealshield.co.uk/billing',
        ['https://app.dealshield.co.uk'],
        fallback,
      );
      expect(res.ok).toBe(false);
    });

    it('blocks unlisted or lookalike redirect origins', () => {
      const res = validatePartnerRedirectUrl(
        'https://app.dealshield.co.uk.evil.example/billing',
        ['https://app.dealshield.co.uk'],
        fallback,
      );
      expect(res.ok).toBe(false);
    });

    it('allows exact allowlisted HTTPS origins and permits loopback ONLY in sandbox_redirect_origins when live billing is off', () => {
      const prod = validatePartnerRedirectUrl(
        'https://app.dealshield.co.uk/settings/billing?ok=1',
        ['https://app.dealshield.co.uk'],
        fallback,
        { isLiveBilling: true },
      );
      expect(prod).toEqual({
        ok: true,
        url: 'https://app.dealshield.co.uk/settings/billing?ok=1',
      });

      const localSandbox = validatePartnerRedirectUrl(
        'http://127.0.0.1:3000/auth/callback?checkout=success',
        [],
        fallback,
        {
          sandboxRedirectOrigins: ['http://127.0.0.1:3000'],
          isLiveBilling: false,
        },
      );
      expect(localSandbox).toEqual({
        ok: true,
        url: 'http://127.0.0.1:3000/auth/callback?checkout=success',
      });

      // Loopback MUST be blocked when live billing is active, even if listed in sandbox_redirect_origins
      const localLive = validatePartnerRedirectUrl(
        'http://127.0.0.1:3000/auth/callback?checkout=success',
        ['http://127.0.0.1:3000'],
        fallback,
        {
          sandboxRedirectOrigins: ['http://127.0.0.1:3000'],
          isLiveBilling: true,
        },
      );
      expect(localLive.ok).toBe(false);

      // Loopback MUST be blocked if only listed in allowed_redirect_origins (production list rejects loopback)
      const localWrongList = validatePartnerRedirectUrl(
        'http://127.0.0.1:3000/billing',
        ['http://127.0.0.1:3000'],
        fallback,
        {
          sandboxRedirectOrigins: [],
          isLiveBilling: false,
        },
      );
      expect(localWrongList.ok).toBe(false);
    });
  });

  describe('isValidPartnerIdempotencyKey', () => {
    it('accepts strong alphanumeric/delimited idempotency keys', () => {
      expect(isValidPartnerIdempotencyKey('ds_insp_987654321:v1')).toBe(true);
      expect(isValidPartnerIdempotencyKey('dealshield-veh-42.req_01')).toBe(true);
    });

    it('rejects missing, short, overlong, or whitespace/unsafe keys', () => {
      expect(isValidPartnerIdempotencyKey(undefined)).toBe(false);
      expect(isValidPartnerIdempotencyKey('short')).toBe(false);
      expect(isValidPartnerIdempotencyKey('has space 12345')).toBe(false);
      expect(isValidPartnerIdempotencyKey('bad/slash/key123')).toBe(false);
      expect(isValidPartnerIdempotencyKey('a'.repeat(121))).toBe(false);
    });
  });

  describe('checkPartnerScopePolicy', () => {
    it('enforces intersection of partner allowed_scopes and dealer granted_scopes', () => {
      const partnerScopes = [
        'dealers:connect',
        'catalog:read',
        'vehicles:identify',
        'reports:read',
        'reports:generate',
      ];
      const dealerScopes = ['catalog:read', 'vehicles:identify', 'reports:read'];

      expect(checkPartnerScopePolicy(partnerScopes, dealerScopes, 'reports:read')).toBe(true);
      expect(checkPartnerScopePolicy(partnerScopes, dealerScopes, 'reports:generate')).toBe(false);
      expect(checkPartnerScopePolicy(partnerScopes, dealerScopes, 'billing:checkout')).toBe(false);
    });

    it('allows dealers:connect pre-link based on partner allowed_scopes alone', () => {
      expect(checkPartnerScopePolicy(['dealers:connect'], null, 'dealers:connect')).toBe(true);
      expect(checkPartnerScopePolicy(['catalog:read'], null, 'dealers:connect')).toBe(false);
    });
  });

  describe('resolveEffectivePartnerRole', () => {
    it('hard-blocks revoked Car AI staff regardless of requested partner role', () => {
      const res = resolveEffectivePartnerRole({
        carAiMembership: { role: 'owner', status: 'revoked' },
        requestedRole: 'owner',
        allowedRoles: PARTNER_ACTION_ROLE_POLICY.generate_report,
      });
      expect(res).toEqual({ ok: false, code: 'STAFF_REVOKED' });
    });

    it('prevents a Car AI viewer from self-escalating via partner-supplied role', () => {
      const res = resolveEffectivePartnerRole({
        carAiMembership: { role: 'viewer', status: 'active' },
        requestedRole: 'owner',
        allowedRoles: PARTNER_ACTION_ROLE_POLICY.generate_report,
      });
      expect(res).toEqual({ ok: false, code: 'INSUFFICIENT_ROLE' });
    });

    it('authorises Car AI active buyer for report generation but blocks billing checkout', () => {
      const reportRes = resolveEffectivePartnerRole({
        carAiMembership: { role: 'buyer', status: 'active' },
        requestedRole: 'buyer',
        allowedRoles: PARTNER_ACTION_ROLE_POLICY.generate_report,
      });
      expect(reportRes).toEqual({ ok: true, role: 'buyer', source: 'car_ai_membership' });

      const billingRes = resolveEffectivePartnerRole({
        carAiMembership: { role: 'buyer', status: 'active' },
        requestedRole: 'manager',
        allowedRoles: PARTNER_ACTION_ROLE_POLICY.create_checkout,
      });
      expect(billingRes).toEqual({ ok: false, code: 'INSUFFICIENT_ROLE' });
    });

    it('defaults omitted partner-delegated role safely to viewer (read-only)', () => {
      const readRes = resolveEffectivePartnerRole({
        carAiMembership: null,
        requestedRole: undefined,
        allowedRoles: PARTNER_ACTION_ROLE_POLICY.list_reports,
      });
      expect(readRes).toEqual({ ok: true, role: 'viewer', source: 'partner_delegated' });

      const genRes = resolveEffectivePartnerRole({
        carAiMembership: null,
        requestedRole: undefined,
        allowedRoles: PARTNER_ACTION_ROLE_POLICY.generate_report,
      });
      expect(genRes).toEqual({ ok: false, code: 'INSUFFICIENT_ROLE' });
    });

    it('maps DealShield roles (owner, admin, manager, sales, inspector) safely without unauthorised credit purchases', () => {
      expect(mapExternalRoleToCarAiRole('owner', 'dealshield')).toBe('owner');
      expect(mapExternalRoleToCarAiRole('admin', 'dealshield')).toBe('manager');
      expect(mapExternalRoleToCarAiRole('manager', 'dealshield')).toBe('buyer');
      expect(mapExternalRoleToCarAiRole('sales', 'dealshield')).toBe('viewer');
      expect(mapExternalRoleToCarAiRole('inspector', 'dealshield')).toBe('viewer');

      // DealShield manager can generate reports, CANNOT initiate credit checkout
      expect(
        resolveEffectivePartnerRole({
          carAiMembership: null,
          requestedRole: 'manager',
          partnerSlug: 'dealshield',
          allowedRoles: PARTNER_ACTION_ROLE_POLICY.generate_report,
        }),
      ).toEqual({ ok: true, role: 'buyer', source: 'partner_delegated' });

      expect(
        resolveEffectivePartnerRole({
          carAiMembership: null,
          requestedRole: 'manager',
          partnerSlug: 'dealshield',
          allowedRoles: PARTNER_ACTION_ROLE_POLICY.create_checkout,
        }),
      ).toEqual({ ok: false, code: 'INSUFFICIENT_ROLE' });

      // DealShield sales & inspector are read-only unless explicitly elevated in Car AI
      expect(
        resolveEffectivePartnerRole({
          carAiMembership: null,
          requestedRole: 'inspector',
          partnerSlug: 'dealshield',
          allowedRoles: PARTNER_ACTION_ROLE_POLICY.generate_report,
        }),
      ).toEqual({ ok: false, code: 'INSUFFICIENT_ROLE' });

      expect(
        resolveEffectivePartnerRole({
          carAiMembership: null,
          requestedRole: 'sales',
          partnerSlug: 'dealshield',
          allowedRoles: PARTNER_ACTION_ROLE_POLICY.list_reports,
        }),
      ).toEqual({ ok: true, role: 'viewer', source: 'partner_delegated' });

      // DealShield admin can open billing checkout unless Car AI explicitly restricts them
      expect(
        resolveEffectivePartnerRole({
          carAiMembership: null,
          requestedRole: 'admin',
          partnerSlug: 'dealshield',
          allowedRoles: PARTNER_ACTION_ROLE_POLICY.create_checkout,
        }),
      ).toEqual({ ok: true, role: 'manager', source: 'partner_delegated' });

      expect(
        resolveEffectivePartnerRole({
          carAiMembership: { role: 'viewer', status: 'active' },
          requestedRole: 'admin',
          partnerSlug: 'dealshield',
          allowedRoles: PARTNER_ACTION_ROLE_POLICY.create_checkout,
        }),
      ).toEqual({ ok: false, code: 'INSUFFICIENT_ROLE' });
    });
  });
});
