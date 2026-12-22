/**
 * Authoritative Retail Affiliate Programme & Profitability Engine.
 * Strictly retail-only: excludes all trade subscriptions (`trade_pro`),
 * dealership accounts, trade reports, and DealShield B2B transactions.
 */

import { CONSUMER_PLAN_SPECS, type ConsumerCheckoutPlanId } from './pricing.ts';

export type RetailPartnerPackageId =
  | 'single_check'
  | 'bundle_2'
  | 'bundle_3'
  | 'buyer_pass'
  | 'bundle_5'
  | 'bundle_10';

export type PartnerApplicationStatus =
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'suspended'
  | 'withdrawn';

export type PartnerCreatorStatus =
  | 'pending_agreement'
  | 'active'
  | 'suspended'
  | 'withdrawn';

export type PartnerAgreementStatus =
  | 'draft'
  | 'pending_acceptance'
  | 'active'
  | 'superseded'
  | 'revoked';

export type PartnerCampaignStatus =
  | 'draft'
  | 'active'
  | 'paused'
  | 'expired'
  | 'suspended';

export type PartnerCommissionType =
  | 'fixed_per_package'
  | 'fixed_per_credit'
  | 'percent_net_revenue';

export type PartnerDiscountType = 'none' | 'fixed_pence' | 'percent_bps';

export type PartnerLedgerStatus =
  | 'pending'
  | 'approved'
  | 'payable'
  | 'paid'
  | 'reversed'
  | 'disputed';

export interface PackageCommercialRule {
  eligible?: boolean;
  commissionType?: PartnerCommissionType;
  commissionValue?: number;
  discountType?: PartnerDiscountType;
  discountValue?: number;
  firstPurchaseOnly?: boolean;
}

export interface PartnerAgreementRecord {
  id: string;
  creator_id: string;
  version: number;
  status: PartnerAgreementStatus;
  title?: string;
  summary_notes?: string | null;
  attribution_window_days: number;
  holding_period_days: number;
  minimum_payout_pence: number;
  first_purchase_only: boolean;
  allow_repeat_purchases: boolean;
  vat_rate_bps: number;
  default_commission_type: PartnerCommissionType;
  default_commission_value: number;
  default_discount_type: PartnerDiscountType;
  default_discount_value: number;
  package_rules: Record<string, PackageCommercialRule>;
  accepted_at?: string | null;
}

export interface PartnerCampaignRecord {
  id: string;
  creator_id: string;
  agreement_id?: string | null;
  name: string;
  referral_code: string;
  promo_code?: string | null;
  status: PartnerCampaignStatus;
  eligible_packages: string[];
  discount_type: PartnerDiscountType;
  discount_value: number;
  package_discount_overrides: Record<string, { discountType?: PartnerDiscountType; discountValue?: number }>;
  commission_overrides: Record<string, { commissionType?: PartnerCommissionType; commissionValue?: number }>;
  starts_at?: string | null;
  expires_at?: string | null;
  max_redemptions?: number | null;
  redemptions_count: number;
  first_purchase_only: boolean;
  sponsorship_spend_pence: number;
  sponsorship_cost_basis?: 'estimated' | 'actual';
  stripe_coupon_id?: string | null;
  stripe_promotion_code_id?: string | null;
}

export interface PartnerProgrammeCostAssumptions {
  minContributionMarginBps: number;
  vatRateBps: number;
  supplierCostPerCreditPence: number;
  aiCostPerCreditPence: number;
  paymentFeeBps: number;
  paymentFeeFixedPence: number;
}

export const DEFAULT_PARTNER_COST_ASSUMPTIONS: PartnerProgrammeCostAssumptions = {
  minContributionMarginBps: 3500, // 35%
  vatRateBps: 2000, // 20% UK VAT
  supplierCostPerCreditPence: 215, // Experian £1.50 + Salvage £0.20 + Valuation £0.45
  aiCostPerCreditPence: 30,
  paymentFeeBps: 150, // 1.5%
  paymentFeeFixedPence: 20, // 20p
};

export const RETAIL_ELIGIBLE_PACKAGE_IDS: ReadonlySet<string> = new Set<RetailPartnerPackageId>([
  'single_check',
  'bundle_2',
  'bundle_3',
  'buyer_pass',
  'bundle_5',
  'bundle_10',
]);

/**
 * Strictly enforces Section 1: retail consumer report packages ONLY.
 * Trade subscriptions (`trade_pro`), dealership bundles, and DealShield B2B orders return false.
 */
export function isRetailPartnerEligiblePackage(
  packageId: string | null | undefined,
  context?: string | null,
): packageId is RetailPartnerPackageId {
  if (context && context.toLowerCase() !== 'retail') return false;
  if (!packageId) return false;
  if (packageId.startsWith('trade_') || packageId === 'trade_pro') return false;
  return RETAIL_ELIGIBLE_PACKAGE_IDS.has(packageId);
}

/**
 * Resolves the effective discount rule for a given retail package using priority:
 * Campaign package override -> Campaign default -> Agreement package rule -> Agreement default.
 */
export function resolveEffectiveDiscountRule(params: {
  packageId: RetailPartnerPackageId;
  agreement: PartnerAgreementRecord;
  campaign?: PartnerCampaignRecord | null;
}): { discountType: PartnerDiscountType; discountValue: number } {
  const pkgOverride = params.campaign?.package_discount_overrides?.[params.packageId];
  if (pkgOverride?.discountType) {
    return {
      discountType: pkgOverride.discountType,
      discountValue: Math.max(0, Math.round(pkgOverride.discountValue ?? 0)),
    };
  }
  if (params.campaign && params.campaign.discount_type !== 'none' && params.campaign.discount_value > 0) {
    return {
      discountType: params.campaign.discount_type,
      discountValue: Math.max(0, Math.round(params.campaign.discount_value)),
    };
  }
  const agreementPkg = params.agreement.package_rules?.[params.packageId];
  if (agreementPkg?.discountType) {
    return {
      discountType: agreementPkg.discountType,
      discountValue: Math.max(0, Math.round(agreementPkg.discountValue ?? 0)),
    };
  }
  return {
    discountType: params.agreement.default_discount_type ?? 'none',
    discountValue: Math.max(0, Math.round(params.agreement.default_discount_value ?? 0)),
  };
}

/**
 * Resolves effective commission rule for a retail package using priority:
 * Campaign package override -> Agreement package rule -> Agreement default.
 */
export function resolveEffectiveCommissionRule(params: {
  packageId: RetailPartnerPackageId;
  agreement: PartnerAgreementRecord;
  campaign?: PartnerCampaignRecord | null;
}): { commissionType: PartnerCommissionType; commissionValue: number } {
  const campOverride = params.campaign?.commission_overrides?.[params.packageId];
  if (campOverride?.commissionType) {
    return {
      commissionType: campOverride.commissionType,
      commissionValue: Math.max(0, Math.round(campOverride.commissionValue ?? 0)),
    };
  }
  const pkgRule = params.agreement.package_rules?.[params.packageId];
  if (pkgRule?.commissionType) {
    return {
      commissionType: pkgRule.commissionType,
      commissionValue: Math.max(0, Math.round(pkgRule.commissionValue ?? 0)),
    };
  }
  return {
    commissionType: params.agreement.default_commission_type,
    commissionValue: Math.max(0, Math.round(params.agreement.default_commission_value)),
  };
}

export function calculateRetailDiscountPence(
  grossPricePence: number,
  discountType: PartnerDiscountType,
  discountValue: number,
): number {
  const gross = Math.max(0, Math.round(grossPricePence));
  const val = Math.max(0, Math.round(discountValue));
  if (discountType === 'none' || val <= 0 || gross <= 0) return 0;
  if (discountType === 'fixed_pence') {
    return Math.min(gross, val);
  }
  // percent_bps (e.g. 1500 = 15%, capped at 100%)
  const clampedBps = Math.min(10_000, val);
  return Math.min(gross, Math.round((gross * clampedBps) / 10_000));
}

export function extractVatAndNetExVat(
  netPaidIncVatPence: number,
  vatRateBps: number,
): { vatPence: number; netExVatPence: number } {
  const paid = Math.max(0, Math.round(netPaidIncVatPence));
  const bps = Math.max(0, Math.round(vatRateBps));
  if (paid === 0 || bps === 0) {
    return { vatPence: 0, netExVatPence: paid };
  }
  const netExVatPence = Math.round((paid * 10_000) / (10_000 + bps));
  const vatPence = Math.max(0, paid - netExVatPence);
  return { vatPence, netExVatPence };
}

/**
 * Authoritative creator commission calculation:
 * - `fixed_per_package`: fixed pence per completed retail package purchase
 * - `fixed_per_credit`: fixed pence multiplied by report credits sold
 * - `percent_net_revenue`: percentage (bps) of discounted revenue EXCLUDING VAT
 */
export function calculateCreatorCommissionPence(params: {
  commissionType: PartnerCommissionType;
  commissionValue: number;
  reportCreditsSold: number;
  netExVatPence: number;
}): number {
  const value = Math.max(0, Math.round(params.commissionValue));
  const credits = Math.max(1, Math.round(params.reportCreditsSold));
  const netExVat = Math.max(0, Math.round(params.netExVatPence));

  if (value === 0) return 0;
  if (params.commissionType === 'fixed_per_package') {
    return value;
  }
  if (params.commissionType === 'fixed_per_credit') {
    return value * credits;
  }
  // percent_net_revenue (bps, e.g. 1500 = 15% of discounted net ex-VAT)
  const clampedBps = Math.min(8_000, value);
  return Math.round((netExVat * clampedBps) / 10_000);
}

/**
 * Deterministic eligibility validator for creator campaigns & promo codes.
 * Enforces: retail-only package, active creator, accepted active agreement,
 * active campaign, start/expiry window, redemption cap, and first-purchase restriction.
 */
export function evaluateCampaignEligibility(params: {
  packageId: string;
  creatorStatus: PartnerCreatorStatus;
  agreement: PartnerAgreementRecord | null;
  campaign: PartnerCampaignRecord;
  isFirstRetailPurchase: boolean;
  nowMs?: number;
  context?: string | null;
}): { eligible: boolean; reason?: string } {
  const now = params.nowMs ?? Date.now();

  if (!isRetailPartnerEligiblePackage(params.packageId, params.context)) {
    return {
      eligible: false,
      reason: 'Partner discounts and commissions apply to retail consumer report packages only (trade products excluded).',
    };
  }

  if (params.creatorStatus !== 'active') {
    return { eligible: false, reason: 'This partner account is not currently active.' };
  }

  if (!params.agreement || params.agreement.status !== 'active' || !params.agreement.accepted_at) {
    return {
      eligible: false,
      reason: 'This partner has not accepted an active commercial agreement yet.',
    };
  }

  if (params.campaign.status !== 'active') {
    return { eligible: false, reason: 'This promotional campaign is not active.' };
  }

  if (params.campaign.starts_at && Date.parse(params.campaign.starts_at) > now) {
    return { eligible: false, reason: 'This promotional code is not active yet.' };
  }

  if (params.campaign.expires_at && Date.parse(params.campaign.expires_at) < now) {
    return { eligible: false, reason: 'This promotional code has expired.' };
  }

  if (
    typeof params.campaign.max_redemptions === 'number' &&
    params.campaign.redemptions_count >= params.campaign.max_redemptions
  ) {
    return { eligible: false, reason: 'This promotional code has reached its redemption limit.' };
  }

  if (
    Array.isArray(params.campaign.eligible_packages) &&
    params.campaign.eligible_packages.length > 0 &&
    !params.campaign.eligible_packages.includes(params.packageId)
  ) {
    return {
      eligible: false,
      reason: 'This promotional code is not eligible for the selected report package.',
    };
  }

  const pkgRule = params.agreement.package_rules?.[params.packageId];
  if (pkgRule && pkgRule.eligible === false) {
    return {
      eligible: false,
      reason: 'This report package is excluded under the creator commercial agreement.',
    };
  }

  const requireFirst =
    params.campaign.first_purchase_only ||
    params.agreement.first_purchase_only ||
    Boolean(pkgRule?.firstPurchaseOnly) ||
    !params.agreement.allow_repeat_purchases;

  if (requireFirst && !params.isFirstRetailPurchase) {
    return {
      eligible: false,
      reason: 'This promotional offer is restricted to a customer’s first retail purchase.',
    };
  }

  return { eligible: true };
}

/**
 * Deterministic attribution precedence rule (Section 5):
 * 1. Explicit valid promo code entered at checkout wins over older referral links.
 * 2. Otherwise active referral link from current session wins over older stored account attribution.
 * 3. Otherwise persisted non-expired account attribution applies.
 */
export function resolveDeterministicAttributionSource(params: {
  explicitPromoCode?: string | null;
  sessionReferralCode?: string | null;
  accountReferralCode?: string | null;
}): { code: string | null; source: 'promo_code' | 'referral_link' | 'account_attribution' | null } {
  const clean = (v?: string | null) => {
    const s = (v ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    return s.length >= 2 && s.length <= 32 ? s : null;
  };
  const promo = clean(params.explicitPromoCode);
  if (promo) return { code: promo, source: 'promo_code' };
  const ref = clean(params.sessionReferralCode);
  if (ref) return { code: ref, source: 'referral_link' };
  const acct = clean(params.accountReferralCode);
  if (acct) return { code: acct, source: 'account_attribution' };
  return { code: null, source: null };
}

export interface PackageProfitabilityProjection {
  packageId: RetailPartnerPackageId;
  label: string;
  credits: number;
  grossPricePence: number;
  discountPence: number;
  netPaidIncVatPence: number;
  vatPence: number;
  netExVatPence: number;
  commissionType: PartnerCommissionType;
  commissionValue: number;
  commissionPence: number;
  supplierCostPence: number;
  aiCostPence: number;
  paymentFeePence: number;
  totalVariableCostPence: number;
  contributionProfitPence: number;
  contributionMarginPct: number;
  minMarginPct: number;
  belowMarginThreshold: boolean;
}

/**
 * Authoritative retail package profitability calculator used by Admin Margin Simulator
 * and recorded against every qualifying ledger entry.
 */
export function calculateRetailPackageProfitability(params: {
  packageId: RetailPartnerPackageId;
  discountType: PartnerDiscountType;
  discountValue: number;
  commissionType: PartnerCommissionType;
  commissionValue: number;
  assumptions?: Partial<PartnerProgrammeCostAssumptions>;
}): PackageProfitabilityProjection {
  const spec = CONSUMER_PLAN_SPECS[params.packageId as ConsumerCheckoutPlanId];
  const a: PartnerProgrammeCostAssumptions = {
    ...DEFAULT_PARTNER_COST_ASSUMPTIONS,
    ...params.assumptions,
  };

  const grossPricePence = spec.pricePence;
  const credits = Math.max(1, spec.credits);
  const discountPence = calculateRetailDiscountPence(
    grossPricePence,
    params.discountType,
    params.discountValue,
  );
  const netPaidIncVatPence = Math.max(0, grossPricePence - discountPence);
  const { vatPence, netExVatPence } = extractVatAndNetExVat(netPaidIncVatPence, a.vatRateBps);
  const commissionPence = calculateCreatorCommissionPence({
    commissionType: params.commissionType,
    commissionValue: params.commissionValue,
    reportCreditsSold: credits,
    netExVatPence,
  });

  const supplierCostPence = a.supplierCostPerCreditPence * credits;
  const aiCostPence = a.aiCostPerCreditPence * credits;
  const paymentFeePence =
    netPaidIncVatPence > 0
      ? Math.round((netPaidIncVatPence * a.paymentFeeBps) / 10_000) + a.paymentFeeFixedPence
      : 0;
  const totalVariableCostPence =
    commissionPence + supplierCostPence + aiCostPence + paymentFeePence;
  const contributionProfitPence = netExVatPence - totalVariableCostPence;
  const contributionMarginPct =
    netExVatPence > 0
      ? Number(((contributionProfitPence / netExVatPence) * 100).toFixed(1))
      : 0;
  const minMarginPct = Number((a.minContributionMarginBps / 100).toFixed(1));

  return {
    packageId: params.packageId,
    label: spec.label,
    credits,
    grossPricePence,
    discountPence,
    netPaidIncVatPence,
    vatPence,
    netExVatPence,
    commissionType: params.commissionType,
    commissionValue: params.commissionValue,
    commissionPence,
    supplierCostPence,
    aiCostPence,
    paymentFeePence,
    totalVariableCostPence,
    contributionProfitPence,
    contributionMarginPct,
    minMarginPct,
    belowMarginThreshold: contributionMarginPct < minMarginPct,
  };
}

/**
 * Generates RFC 4180 CSV with formula-injection protection (prefixes cells starting with =,+,-,@).
 */
export function buildSafeCsv(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const escapeCell = (val: string | number | null | undefined): string => {
    let str = val === null || val === undefined ? '' : String(val);
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  return [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\n');
}
