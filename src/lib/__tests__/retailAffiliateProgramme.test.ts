import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildSafeCsv,
  calculateCreatorCommissionPence,
  calculateRetailDiscountPence,
  calculateRetailPackageProfitability,
  DEFAULT_PARTNER_COST_ASSUMPTIONS,
  evaluateCampaignEligibility,
  extractVatAndNetExVat,
  isRetailPartnerEligiblePackage,
  resolveDeterministicAttributionSource,
  resolveEffectiveCommissionRule,
  resolveEffectiveDiscountRule,
  type PartnerAgreementRecord,
  type PartnerCampaignRecord,
} from '../../../supabase/functions/_shared/partnerProgramme';

const ROOT = path.resolve(__dirname, '../../..');

function makeAgreement(overrides: Partial<PartnerAgreementRecord> = {}): PartnerAgreementRecord {
  return {
    id: 'ag-1',
    creator_id: 'cr-1',
    version: 1,
    status: 'active',
    title: 'Retail Partner Agreement v1',
    attribution_window_days: 30,
    holding_period_days: 14,
    minimum_payout_pence: 2500,
    first_purchase_only: false,
    allow_repeat_purchases: true,
    vat_rate_bps: 2000, // 20% UK VAT
    default_commission_type: 'fixed_per_package',
    default_commission_value: 300, // £3.00
    default_discount_type: 'percent_bps',
    default_discount_value: 1000, // 10%
    package_rules: {
      single_check: {
        eligible: true,
        commissionType: 'fixed_per_package',
        commissionValue: 300, // £3
        discountType: 'percent_bps',
        discountValue: 1000, // 10%
      },
      bundle_2: {
        eligible: true,
        commissionType: 'fixed_per_package',
        commissionValue: 500, // £5
        discountType: 'fixed_pence',
        discountValue: 400, // £4 off
      },
      bundle_3: {
        eligible: true,
        commissionType: 'fixed_per_package',
        commissionValue: 700, // £7
        discountType: 'percent_bps',
        discountValue: 1500, // 15%
      },
    },
    accepted_at: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

function makeCampaign(overrides: Partial<PartnerCampaignRecord> = {}): PartnerCampaignRecord {
  return {
    id: 'camp-1',
    creator_id: 'cr-1',
    name: 'YouTube Launch',
    referral_code: 'ALEXYT',
    promo_code: 'ALEX10',
    status: 'active',
    eligible_packages: ['single_check', 'bundle_2', 'bundle_3'],
    discount_type: 'none',
    discount_value: 0,
    package_discount_overrides: {},
    commission_overrides: {},
    starts_at: '2026-01-01T00:00:00Z',
    expires_at: '2027-12-31T23:59:59Z',
    max_redemptions: 500,
    redemptions_count: 10,
    first_purchase_only: false,
    sponsorship_spend_pence: 0,
    stripe_coupon_id: 'coup_test',
    stripe_promotion_code_id: 'promo_test',
    ...overrides,
  };
}

describe('Car AI Retail Partner Programme — Scope & Eligibility', () => {
  it('enforces retail-only eligibility and excludes all trade / DealShield products', () => {
    expect(isRetailPartnerEligiblePackage('single_check', 'retail')).toBe(true);
    expect(isRetailPartnerEligiblePackage('bundle_2', 'retail')).toBe(true);
    expect(isRetailPartnerEligiblePackage('bundle_3', 'retail')).toBe(true);

    // Strictly excluded B2B products & contexts
    expect(isRetailPartnerEligiblePackage('trade_pro', 'retail')).toBe(false);
    expect(isRetailPartnerEligiblePackage('trade_payg_10', 'retail')).toBe(false);
    expect(isRetailPartnerEligiblePackage('trade_sub_30', 'retail')).toBe(false);
    expect(isRetailPartnerEligiblePackage('single_check', 'trade')).toBe(false);
    expect(isRetailPartnerEligiblePackage('bundle_3', 'dealshield')).toBe(false);
  });

  it('blocks unapproved, pending-agreement, suspended, expired, capped, and repeat-restricted purchases', () => {
    const ag = makeAgreement();
    const camp = makeCampaign();
    const nowMs = Date.parse('2026-12-22T12:00:00Z');

    expect(
      evaluateCampaignEligibility({
        packageId: 'single_check',
        creatorStatus: 'active',
        agreement: ag,
        campaign: camp,
        isFirstRetailPurchase: true,
        nowMs,
      }).eligible,
    ).toBe(true);

    // Trade product blocked
    expect(
      evaluateCampaignEligibility({
        packageId: 'trade_pro',
        creatorStatus: 'active',
        agreement: ag,
        campaign: camp,
        isFirstRetailPurchase: true,
        nowMs,
      }).eligible,
    ).toBe(false);

    // Creator pending agreement or suspended blocked
    expect(
      evaluateCampaignEligibility({
        packageId: 'single_check',
        creatorStatus: 'pending_agreement',
        agreement: ag,
        campaign: camp,
        isFirstRetailPurchase: true,
        nowMs,
      }).eligible,
    ).toBe(false);
    expect(
      evaluateCampaignEligibility({
        packageId: 'single_check',
        creatorStatus: 'suspended',
        agreement: ag,
        campaign: camp,
        isFirstRetailPurchase: true,
        nowMs,
      }).eligible,
    ).toBe(false);

    // Agreement not yet accepted by creator blocked
    expect(
      evaluateCampaignEligibility({
        packageId: 'single_check',
        creatorStatus: 'active',
        agreement: makeAgreement({ status: 'pending_acceptance', accepted_at: null }),
        campaign: camp,
        isFirstRetailPurchase: true,
        nowMs,
      }).eligible,
    ).toBe(false);

    // Expired campaign blocked
    expect(
      evaluateCampaignEligibility({
        packageId: 'single_check',
        creatorStatus: 'active',
        agreement: ag,
        campaign: makeCampaign({ expires_at: '2026-12-01T00:00:00Z' }),
        isFirstRetailPurchase: true,
        nowMs,
      }).eligible,
    ).toBe(false);

    // Max redemptions reached blocked
    expect(
      evaluateCampaignEligibility({
        packageId: 'single_check',
        creatorStatus: 'active',
        agreement: ag,
        campaign: makeCampaign({ max_redemptions: 10, redemptions_count: 10 }),
        isFirstRetailPurchase: true,
        nowMs,
      }).eligible,
    ).toBe(false);

    // First-purchase-only enforcement
    expect(
      evaluateCampaignEligibility({
        packageId: 'single_check',
        creatorStatus: 'active',
        agreement: ag,
        campaign: makeCampaign({ first_purchase_only: true }),
        isFirstRetailPurchase: false,
        nowMs,
      }).eligible,
    ).toBe(false);
  });
});

describe('Car AI Retail Partner Programme — Discounts, Commissions & Attribution', () => {
  it('supports distinct fixed-per-package commissions per retail package (£3 / £5 / £7)', () => {
    const ag = makeAgreement();
    const camp = makeCampaign();

    const r1 = resolveEffectiveCommissionRule({ packageId: 'single_check', agreement: ag, campaign: camp });
    const r2 = resolveEffectiveCommissionRule({ packageId: 'bundle_2', agreement: ag, campaign: camp });
    const r3 = resolveEffectiveCommissionRule({ packageId: 'bundle_3', agreement: ag, campaign: camp });

    expect(
      calculateCreatorCommissionPence({
        commissionType: r1.commissionType,
        commissionValue: r1.commissionValue,
        reportCreditsSold: 1,
        netExVatPence: 1499,
      }),
    ).toBe(300);

    expect(
      calculateCreatorCommissionPence({
        commissionType: r2.commissionType,
        commissionValue: r2.commissionValue,
        reportCreditsSold: 2,
        netExVatPence: 2498,
      }),
    ).toBe(500);

    expect(
      calculateCreatorCommissionPence({
        commissionType: r3.commissionType,
        commissionValue: r3.commissionValue,
        reportCreditsSold: 3,
        netExVatPence: 3185,
      }),
    ).toBe(700);
  });

  it('supports fixed-per-credit commission scaling across multi-car bundles', () => {
    expect(
      calculateCreatorCommissionPence({
        commissionType: 'fixed_per_credit',
        commissionValue: 300, // £3 per credit sold
        reportCreditsSold: 3,
        netExVatPence: 3748,
      }),
    ).toBe(900);
  });

  it('calculates percentage commission strictly on discounted net revenue excluding UK VAT', () => {
    // £19.99 gross, 10% off = £2.00 discount -> £17.99 net paid -> ex-VAT at 20% = £14.99 (1499p)
    const discountPence = calculateRetailDiscountPence(1999, 'percent_bps', 1000);
    expect(discountPence).toBe(200);
    const netPaidPence = 1999 - discountPence;
    expect(netPaidPence).toBe(1799);

    const { netExVatPence, vatPence } = extractVatAndNetExVat(netPaidPence, 2000);
    expect(netExVatPence).toBe(1499);
    expect(vatPence).toBe(300);

    // 20% commission on net ex-VAT (1499p) = 300p
    const commission = calculateCreatorCommissionPence({
      commissionType: 'percent_net_revenue',
      commissionValue: 2000,
      reportCreditsSold: 1,
      netExVatPence,
    });
    expect(commission).toBe(300);
  });

  it('applies campaign-level overrides cleanly and clamps fixed discounts safely', () => {
    const ag = makeAgreement();
    const camp = makeCampaign({
      package_discount_overrides: {
        bundle_3: { discountType: 'fixed_pence', discountValue: 600 },
      },
      commission_overrides: {
        bundle_3: { commissionType: 'fixed_per_package', commissionValue: 850 },
      },
    });

    const disc = resolveEffectiveDiscountRule({ packageId: 'bundle_3', agreement: ag, campaign: camp });
    expect(disc).toEqual({ discountType: 'fixed_pence', discountValue: 600 });

    const comm = resolveEffectiveCommissionRule({ packageId: 'bundle_3', agreement: ag, campaign: camp });
    expect(comm).toEqual({ commissionType: 'fixed_per_package', commissionValue: 850 });

    // Clamping: fixed discount exceeding gross price never yields negative charge
    expect(calculateRetailDiscountPence(1999, 'fixed_pence', 5000)).toBe(1999);
  });

  it('resolves deterministic attribution precedence: explicit promo > session ref > persisted account', () => {
    expect(
      resolveDeterministicAttributionSource({
        explicitPromoCode: 'DIRECT10',
        sessionReferralCode: 'LINKREF',
        accountReferralCode: 'OLDREF',
      }),
    ).toEqual({ source: 'promo_code', code: 'DIRECT10' });

    expect(
      resolveDeterministicAttributionSource({
        explicitPromoCode: '',
        sessionReferralCode: 'LINKREF',
        accountReferralCode: 'OLDREF',
      }),
    ).toEqual({ source: 'referral_link', code: 'LINKREF' });

    expect(
      resolveDeterministicAttributionSource({
        explicitPromoCode: null,
        sessionReferralCode: null,
        accountReferralCode: 'OLDREF',
      }),
    ).toEqual({ source: 'account_attribution', code: 'OLDREF' });

    expect(resolveDeterministicAttributionSource({})).toEqual({ source: null, code: null });
  });
});

describe('Car AI Retail Partner Programme — Profitability Calculator & CSV Security', () => {
  it('computes package contribution profit and warns when proposed terms breach margin floor', () => {
    // Healthy deal: £19.99 single check, 10% off, £3 commission -> well above 40% margin floor
    const healthy = calculateRetailPackageProfitability({
      packageId: 'single_check',
      discountType: 'percent_bps',
      discountValue: 1000,
      commissionType: 'fixed_per_package',
      commissionValue: 300,
      assumptions: DEFAULT_PARTNER_COST_ASSUMPTIONS,
    });
    expect(healthy.belowMarginThreshold).toBe(false);
    expect(healthy.contributionProfitPence).toBeGreaterThan(800);

    // Over-generous deal on 3-car pack: 35% off + £12 commission -> breaches 40% floor!
    const risky = calculateRetailPackageProfitability({
      packageId: 'bundle_3',
      discountType: 'percent_bps',
      discountValue: 3500,
      commissionType: 'fixed_per_package',
      commissionValue: 1200,
      assumptions: DEFAULT_PARTNER_COST_ASSUMPTIONS,
    });
    expect(risky.belowMarginThreshold).toBe(true);
    expect(risky.contributionMarginPct).toBeLessThan(risky.minMarginPct);
  });

  it('neutralises spreadsheet formula injection in CSV exports', () => {
    const csv = buildSafeCsv(['Creator', 'Notes'], [['=CMD()', '+1234']]);
    expect(csv).toContain("'=CMD()");
    expect(csv).toContain("'+1234");
  });
});

describe('Car AI Retail Partner Programme — Security, Migration & Supplier Cap Controls', () => {
  const migrationSql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20261222120000_retail_affiliate_programme.sql'),
    'utf8',
  );
  const portalFn = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/partner-portal/index.ts'),
    'utf8',
  );
  const adminFn = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/partner-admin/index.ts'),
    'utf8',
  );
  const checkoutFn = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/billing-checkout/index.ts'),
    'utf8',
  );
  const webhookFn = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/stripe-webhook/index.ts'),
    'utf8',
  );

  it('removes the arbitrary £250 daily sales cap while preserving emergency pause and alert thresholds', () => {
    expect(migrationSql).toContain('enforce_hard_daily_cap boolean not null default false');
    expect(migrationSql).toContain('enforce_hard_daily_cap = false');
    expect(migrationSql).toContain('daily_alert_threshold_pence');
    expect(migrationSql).toContain('v_ctrl.paid_lookups_paused');
  });

  it('enforces RLS isolation, zero auth.role(), service-role-only ledger, and atomic refund/dispute RPC', () => {
    expect(migrationSql).not.toContain('auth.role()');
    expect(migrationSql).toContain('alter table public.partner_commission_ledger enable row level security');
    expect(migrationSql).toContain('revoke all on table public.partner_commission_ledger from anon, authenticated');
    expect(migrationSql).toContain('grant all on table public.partner_commission_ledger to service_role');
    expect(migrationSql).toContain('create or replace function public.redeem_creator_demo_credit');
    expect(migrationSql).toContain(
      'create or replace function public.adjust_partner_commission_for_refund_or_dispute',
    );
    expect(migrationSql).toContain("set search_path = ''");
    expect(migrationSql).toContain(
      'revoke all on function public.adjust_partner_commission_for_refund_or_dispute',
    );
  });

  it('enforces admin RBAC, creator isolation, zero customer PII, trade exclusion, and idempotent webhook commission ledger', () => {
    // Admin endpoint strictly checks requireAdminUser
    expect(adminFn).toContain('requireAdminUser(req)');
    // Portal never selects buyer_user_id or customer email for creator ledger
    expect(portalFn).not.toContain('buyer_user_id');
    expect(portalFn).toContain('Self-referral is not permitted');
    // Checkout rejects promo codes on trade plans and enforces retail-only attribution
    expect(checkoutFn).toContain('isRetailPartnerEligiblePackage');
    expect(checkoutFn).toContain('retail consumer report packages');
    // Webhook skips trade purchases, prevents duplicate commission on billing_event_id, and reverses refunds/disputes
    expect(webhookFn).toContain('on_conflict=billing_event_id');
    expect(webhookFn).toContain('adjust_partner_commission_for_refund_or_dispute');
    expect(webhookFn).toContain("event.type === 'charge.dispute.created'");
  });
});
