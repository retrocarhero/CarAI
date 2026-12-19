import { supabase } from './supabaseClient';

export type DealerVerificationStatus =
  | 'unverified'
  | 'pending_review'
  | 'further_info_required'
  | 'approved'
  | 'rejected'
  | 'suspended';

export type BusinessStructure =
  | 'limited_company'
  | 'llp'
  | 'partnership'
  | 'sole_trader'
  | 'other';

export interface TradePackage {
  id: string;
  name: string;
  description: string;
  package_type: 'payg_bundle' | 'subscription' | 'enterprise';
  report_tier: 'current_comprehensive' | 'enhanced_future';
  credits: number;
  price_ex_vat_pence: number;
  currency: string;
  billing_interval: 'one_off' | 'month' | 'custom';
  credit_expiry_days: number;
  status: 'provisional' | 'approved' | 'archived';
  is_visible_public: boolean;
  is_purchasable: boolean;
  sort_order: number;
}

export interface UnitEconomicsResult {
  pricePerReportPence: number;
  variableCostPerReportPence: number;
  contributionPerReportPence: number;
  marginPct: number;
  meetsMarginFloor: boolean;
  minAllowedPricePerReportPence: number;
  totalContributionPence: number;
}

export const CURRENT_ESTIMATED_COST_PENCE = 295; // £2.95
export const ENHANCED_ESTIMATED_COST_PENCE = 596; // £5.96 (pending confirmation)
export const DEFAULT_MIN_MARGIN_BPS = 4000; // 40%

/**
 * Mirrors server-side margin computation (`supabase/functions/_shared/trade.ts`)
 * for instant display and unit testing. Server always enforces independently.
 */
export function calculateTradeUnitEconomics(params: {
  priceExVatPence: number;
  credits: number;
  variableCostPerReportPence: number;
  minMarginBps?: number;
}): UnitEconomicsResult {
  const minBps = params.minMarginBps ?? DEFAULT_MIN_MARGIN_BPS;
  const credits = Math.max(1, params.credits);
  const pricePerReportPence = Math.round(params.priceExVatPence / credits);
  const contributionPerReportPence = pricePerReportPence - params.variableCostPerReportPence;
  const marginPct =
    pricePerReportPence > 0
      ? Math.round((contributionPerReportPence / pricePerReportPence) * 10_000) / 100
      : 0;
  const denom = Math.max(0.05, 1 - minBps / 10_000);
  const minAllowedPricePerReportPence = Math.ceil(params.variableCostPerReportPence / denom);
  return {
    pricePerReportPence,
    variableCostPerReportPence: params.variableCostPerReportPence,
    contributionPerReportPence,
    marginPct,
    meetsMarginFloor: marginPct >= minBps / 100,
    minAllowedPricePerReportPence,
    totalContributionPence: contributionPerReportPence * credits,
  };
}

/**
 * Provisional fallback packages (matches `trade_packages` seed — always `is_purchasable: false`
 * until the founder explicitly approves and connects Stripe Price IDs).
 */
export const PROVISIONAL_TRADE_PACKAGES: TradePackage[] = [
  {
    id: 'trade_payg_10',
    name: '10 Report Bundle',
    description: 'Pay-as-you-go pack for occasional trade buying.',
    package_type: 'payg_bundle',
    report_tier: 'current_comprehensive',
    credits: 10,
    price_ex_vat_pence: 8490,
    currency: 'GBP',
    billing_interval: 'one_off',
    credit_expiry_days: 180,
    status: 'provisional',
    is_visible_public: true,
    is_purchasable: false,
    sort_order: 10,
  },
  {
    id: 'trade_payg_30',
    name: '30 Report Bundle',
    description: 'Flexible volume pack for independent dealers and sourcers.',
    package_type: 'payg_bundle',
    report_tier: 'current_comprehensive',
    credits: 30,
    price_ex_vat_pence: 22470,
    currency: 'GBP',
    billing_interval: 'one_off',
    credit_expiry_days: 180,
    status: 'provisional',
    is_visible_public: true,
    is_purchasable: false,
    sort_order: 20,
  },
  {
    id: 'trade_payg_100',
    name: '100 Report Bundle',
    description: 'High-volume pay-as-you-go bundle for busy forecourts.',
    package_type: 'payg_bundle',
    report_tier: 'current_comprehensive',
    credits: 100,
    price_ex_vat_pence: 69900,
    currency: 'GBP',
    billing_interval: 'one_off',
    credit_expiry_days: 180,
    status: 'provisional',
    is_visible_public: true,
    is_purchasable: false,
    sort_order: 30,
  },
  {
    id: 'trade_sub_10',
    name: 'Trade Monthly 10',
    description: '10 comprehensive reports allocated each billing month.',
    package_type: 'subscription',
    report_tier: 'current_comprehensive',
    credits: 10,
    price_ex_vat_pence: 7490,
    currency: 'GBP',
    billing_interval: 'month',
    credit_expiry_days: 30,
    status: 'provisional',
    is_visible_public: true,
    is_purchasable: false,
    sort_order: 40,
  },
  {
    id: 'trade_sub_30',
    name: 'Trade Monthly 30',
    description: '30 comprehensive reports allocated each billing month.',
    package_type: 'subscription',
    report_tier: 'current_comprehensive',
    credits: 30,
    price_ex_vat_pence: 20970,
    currency: 'GBP',
    billing_interval: 'month',
    credit_expiry_days: 30,
    status: 'provisional',
    is_visible_public: true,
    is_purchasable: false,
    sort_order: 50,
  },
];

export async function fetchPublicTradePackages(): Promise<TradePackage[]> {
  if (!supabase) return PROVISIONAL_TRADE_PACKAGES;
  try {
    const { data, error } = await supabase
      .from('trade_packages')
      .select(
        'id, name, description, package_type, report_tier, credits, price_ex_vat_pence, currency, billing_interval, credit_expiry_days, status, is_visible_public, is_purchasable, sort_order',
      )
      .eq('is_visible_public', true)
      .neq('status', 'archived')
      .order('sort_order', { ascending: true });

    if (error || !Array.isArray(data) || data.length === 0) {
      return PROVISIONAL_TRADE_PACKAGES;
    }
    return data as TradePackage[];
  } catch {
    return PROVISIONAL_TRADE_PACKAGES;
  }
}

export async function invokeTradeFunction<TRes>(
  slug: 'trade-register' | 'trade-account' | 'trade-checkout' | 'trade-report' | 'trade-admin',
  body: Record<string, unknown>,
): Promise<TRes> {
  if (!supabase) throw new Error('Supabase client is not configured.');
  const { data, error } = await supabase.functions.invoke<TRes & { error?: string }>(slug, {
    method: 'POST',
    body,
  });

  if (error) {
    let msg = error.message || `Request to ${slug} failed.`;
    let code: string | undefined;
    const ctx = (error as { context?: Response }).context;
    if (ctx) {
      const raw = await ctx.clone().text().catch(() => '');
      try {
        const parsed = JSON.parse(raw) as { error?: string; message?: string; code?: string };
        msg = parsed.error || parsed.message || msg;
        code = parsed.code;
      } catch {
        if (raw) msg = raw;
      }
    }
    const err = new Error(msg) as Error & { code?: string };
    if (code) err.code = code;
    throw err;
  }

  if (!data || (data as { error?: string }).error) {
    throw new Error((data as { error?: string })?.error || `Request to ${slug} failed.`);
  }
  return data;
}

export function formatPence(pence: number): string {
  return `£${(pence / 100).toFixed(2)}`;
}

export function formatVerificationStatus(status: DealerVerificationStatus): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case 'approved':
      return { label: 'Approved dealer', badgeClass: 'bg-emerald-100 text-emerald-800' };
    case 'pending_review':
      return { label: 'Pending review', badgeClass: 'bg-[#EEF4FF] text-[#0057FF]' };
    case 'further_info_required':
      return { label: 'Further info required', badgeClass: 'bg-amber-100 text-amber-900' };
    case 'rejected':
      return { label: 'Rejected', badgeClass: 'bg-rose-100 text-rose-800' };
    case 'suspended':
      return { label: 'Suspended', badgeClass: 'bg-rose-100 text-rose-900' };
    default:
      return { label: 'Unverified email', badgeClass: 'bg-slate-200 text-slate-700' };
  }
}
