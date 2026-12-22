import { supabase } from './supabaseClient';
import { formatGbp } from './pricingCatalog';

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

export type PartnerCommissionType =
  | 'fixed_per_package'
  | 'fixed_per_credit'
  | 'percent_net_revenue';

export type PartnerDiscountType = 'none' | 'fixed_pence' | 'percent_bps';

export type PartnerCampaignStatus = 'draft' | 'active' | 'paused' | 'suspended' | 'expired';

export type PartnerLedgerStatus =
  | 'pending'
  | 'approved'
  | 'payable'
  | 'paid'
  | 'reversed'
  | 'disputed';

export type RetailPartnerPackageId = 'single_check' | 'bundle_2' | 'bundle_3';

export interface PackageCommercialRule {
  commissionType?: PartnerCommissionType;
  commissionValue?: number;
  discountType?: PartnerDiscountType;
  discountValue?: number;
  eligible?: boolean;
}

export interface PartnerAgreementRecord {
  id: string;
  creator_id: string;
  version: number;
  status: 'draft' | 'pending_acceptance' | 'active' | 'superseded' | 'revoked';
  title: string;
  summary_notes: string | null;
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
  accepted_at: string | null;
  created_at: string;
}

export interface PartnerCampaignWithStats {
  id: string;
  creator_id: string;
  name: string;
  referral_code: string;
  promo_code: string | null;
  status: PartnerCampaignStatus;
  eligible_packages: string[];
  discount_type: PartnerDiscountType;
  discount_value: number;
  package_discount_overrides: Record<string, { discountType?: PartnerDiscountType; discountValue?: number }>;
  commission_overrides: Record<string, { commissionType?: PartnerCommissionType; commissionValue?: number }>;
  starts_at: string | null;
  expires_at: string | null;
  max_redemptions: number | null;
  redemptions_count: number;
  first_purchase_only: boolean;
  sponsorship_spend_pence: number;
  sponsorship_cost_basis?: 'estimated' | 'actual';
  stripe_coupon_id?: string | null;
  stripe_promotion_code_id?: string | null;
  notes?: string | null;
  referralUrl?: string;
  stats?: {
    visits: number;
    freeChecks: number;
    registrations: number;
    sales: number;
    commissionPence: number;
  };
}

export interface PartnerPortalDashboardResponse {
  success: boolean;
  hasCreatorAccount: boolean;
  applicationStatus?: PartnerApplicationStatus | null;
  creator?: {
    id: string;
    displayName: string;
    fullName: string;
    email: string;
    primaryPlatform: string;
    status: PartnerCreatorStatus;
    demoReportCredits: number;
    demoCreditsRedeemed: number;
  };
  activeAgreement?: PartnerAgreementRecord | null;
  pendingAgreement?: PartnerAgreementRecord | null;
  campaigns?: PartnerCampaignWithStats[];
  metrics?: {
    visits: number;
    freeChecks: number;
    registrations: number;
    completedPurchases: number;
    conversionRatePct: number;
    totalEarnedPence: number;
    pendingPence: number;
    approvedPence: number;
    availablePence: number;
    paidPence: number;
    minimumPayoutPence: number;
    holdingPeriodDays: number;
    attributionWindowDays: number;
  };
  ledger?: Array<{
    id: string;
    campaign_id: string | null;
    agreement_version: number;
    package_id: string;
    report_credits_sold: number;
    attribution_source: string;
    promo_code_used: string | null;
    gross_amount_pence: number;
    discount_pence: number;
    net_ex_vat_pence: number;
    commission_type: PartnerCommissionType;
    commission_rate_value: number;
    commission_pence: number;
    currency: string;
    status: PartnerLedgerStatus;
    payable_after: string;
    payout_id: string | null;
    created_at: string;
  }>;
  payouts?: Array<{
    id: string;
    statement_number: string;
    period_start: string;
    period_end: string;
    total_commission_pence: number;
    ledger_count: number;
    status: string;
    payment_reference: string | null;
    payment_method: string | null;
    paid_at: string | null;
    created_at: string;
  }>;
}

export interface PromoValidationResponse {
  valid: boolean;
  reason?: string;
  code?: string;
  creatorName?: string;
  campaignName?: string;
  packageId?: string;
  grossPricePence?: number;
  discountType?: PartnerDiscountType;
  discountValue?: number;
  discountPence?: number;
  finalPricePence?: number;
}

export interface PartnerApplicationPayload {
  fullName: string;
  email: string;
  creatorName: string;
  primaryPlatform: string;
  socialUrls: string[];
  websiteUrl?: string;
  audienceSize: string;
  contentCategory: string;
  country: string;
  proposedCollaboration: string;
  consentPrivacy: boolean;
  consentTerms: boolean;
  consentDisclosure: boolean;
}

export interface PartnerAdminSettings {
  minContributionMarginBps: number;
  vatRateBps: number;
  holdingPeriodDays: number;
  minimumPayoutPence: number;
  attributionWindowDays: number;
  supplierCostPerCreditPence: number;
  aiCostPerCreditPence: number;
  paymentFeeBps: number;
  paymentFeeFixedPence: number;
}

export interface PartnerAdminOverview {
  success: boolean;
  settings: PartnerAdminSettings;
  counts: {
    pendingApplications: number;
    activeCreators: number;
    totalCreators: number;
    activeCampaigns: number;
  };
  funnel: {
    visits: number;
    freeChecks: number;
    registrations: number;
    checkoutsStarted: number;
    purchasesCompleted: number;
    reportsDelivered: number;
    visitToPurchasePct: number;
  };
  financials: {
    completedSales: number;
    grossRevenuePence: number;
    totalDiscountsPence: number;
    netExVatPence: number;
    refundsPence: number;
    disputedCount: number;
    totalCommissionPence: number;
    outstandingLiabilityPence: number;
    paidCommissionPence: number;
    supplierCostPence: number;
    aiCostPence: number;
    paymentFeePence: number;
    sponsorshipSpendPence: number;
    cacPence: number;
    contributionProfitPence: number;
    returnOnMarketingPct: number | null;
    costBasisNote: string;
  };
  breakdowns: {
    byCreator: Array<{
      id: string;
      name: string;
      platform: string;
      sales: number;
      netExVatPence: number;
      commissionPence: number;
      contributionPence: number;
    }>;
    byPlatform: Array<{
      platform: string;
      visits: number;
      sales: number;
      netExVatPence: number;
      commissionPence: number;
    }>;
    byPackage: Array<{
      packageId: string;
      sales: number;
      credits: number;
      netExVatPence: number;
      commissionPence: number;
    }>;
  };
  ledger: Array<{
    id: string;
    billing_event_id: string;
    creator_id: string;
    creatorName: string;
    campaign_id: string | null;
    campaignName: string | null;
    agreement_version: number;
    package_id: string;
    report_credits_sold: number;
    attribution_source: string;
    promo_code_used: string | null;
    gross_amount_pence: number;
    discount_pence: number;
    net_paid_pence: number;
    refunded_amount_pence: number;
    vat_pence: number;
    net_ex_vat_pence: number;
    commission_type: string;
    commission_rate_value: number;
    commission_pence: number;
    supplier_cost_pence: number;
    ai_cost_pence: number;
    payment_fee_pence: number;
    cost_basis: 'estimated' | 'actual';
    status: PartnerLedgerStatus;
    payable_after: string;
    created_at: string;
  }>;
  payouts: Array<{
    id: string;
    creator_id: string;
    creatorName: string;
    statement_number: string;
    period_start: string;
    period_end: string;
    total_commission_pence: number;
    ledger_count: number;
    status: string;
    payment_reference: string | null;
    payment_method: string | null;
    paid_at: string | null;
    created_at: string;
  }>;
}

export interface PartnerApplicationRow {
  id: string;
  full_name: string;
  email: string;
  creator_name: string;
  primary_platform: string;
  social_urls: string[];
  website_url: string | null;
  audience_size: string;
  content_category: string;
  country: string;
  proposed_collaboration: string;
  status: PartnerApplicationStatus;
  internal_notes: string | null;
  created_at: string;
}

export interface PartnerCreatorRow {
  id: string;
  user_id: string | null;
  full_name: string;
  display_name: string;
  email: string;
  primary_platform: string;
  social_urls: string[];
  website_url: string | null;
  country: string;
  status: PartnerCreatorStatus;
  demo_report_credits: number;
  demo_credits_redeemed: number;
  internal_notes: string | null;
  created_at: string;
}

export interface PackageProfitabilitySimulation {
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

async function invokeFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  if (!supabase) {
    throw new Error('Supabase client is not configured in this environment.');
  }
  const { data, error } = await supabase.functions.invoke<T & { error?: string }>(name, {
    body,
  });

  if (error) {
    let msg = error.message || `Request to ${name} failed.`;
    const ctx = (error as { context?: { text?: () => Promise<string> } }).context;
    if (ctx?.text) {
      try {
        const raw = await ctx.text();
        const parsed = JSON.parse(raw) as { error?: string };
        if (parsed.error) msg = parsed.error;
      } catch {
        // ignore parse errors
      }
    }
    throw new Error(msg);
  }
  if (data && typeof data === 'object' && 'error' in data && data.error) {
    throw new Error(String(data.error));
  }
  return data as T;
}

export async function submitPartnerApplication(payload: PartnerApplicationPayload): Promise<{
  success: boolean;
  applicationId: string;
  status: string;
  message: string;
}> {
  return invokeFunction('partner-portal', { action: 'apply', ...payload });
}

export async function validateRetailPromoCode(
  code: string,
  packageId: RetailPartnerPackageId,
): Promise<PromoValidationResponse> {
  return invokeFunction('partner-portal', { action: 'validate_promo', code, packageId });
}

export async function fetchCreatorPortalDashboard(): Promise<PartnerPortalDashboardResponse> {
  return invokeFunction('partner-portal', { action: 'dashboard' });
}

export async function acceptCreatorAgreement(agreementId: string): Promise<{
  success: boolean;
  agreementId: string;
  version: number;
}> {
  return invokeFunction('partner-portal', { action: 'accept_agreement', agreementId });
}

export async function redeemCreatorDemoCredit(): Promise<{
  success: boolean;
  remainingDemoCredits: number;
}> {
  return invokeFunction('partner-portal', { action: 'redeem_demo_credit' });
}

export async function callPartnerAdmin<T = Record<string, unknown>>(
  body: Record<string, unknown>,
): Promise<T> {
  return invokeFunction<T>('partner-admin', body);
}

export function formatCommissionRule(
  type: PartnerCommissionType,
  value: number,
): string {
  if (type === 'fixed_per_package') return `${formatGbp(value)} / package`;
  if (type === 'fixed_per_credit') return `${formatGbp(value)} / credit sold`;
  return `${(value / 100).toFixed(1)}% of net ex-VAT`;
}

export function formatDiscountRule(type: PartnerDiscountType, value: number): string {
  if (type === 'none' || value <= 0) return 'No customer discount';
  if (type === 'fixed_pence') return `${formatGbp(value)} off`;
  return `${(value / 100).toFixed(1)}% off`;
}

export function formatPackageLabel(packageId: string): string {
  if (packageId === 'single_check') return 'Check 1 Car (£19.99)';
  if (packageId === 'bundle_2') return 'Check 2 Cars (£33.98)';
  if (packageId === 'bundle_3') return 'Check 3 Cars (£44.97)';
  return packageId;
}
