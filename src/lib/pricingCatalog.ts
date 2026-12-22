import { supabase } from './supabaseClient';
import type { PlanTier } from '../types/plateIntel';

export type CheckoutPlanId =
  | 'single_check'
  | 'buyer_pass'
  | 'bundle_2'
  | 'bundle_3'
  | 'bundle_5'
  | 'bundle_10'
  | 'trade_pro';

export interface ReportPackage {
  id: CheckoutPlanId;
  name: string;
  tagline: string;
  planTier: Extract<PlanTier, 'buyer_pass' | 'trade_pro'>;
  credits: number;
  monthlyCap: number | null;
  pricePence: number;
  currency: string;
  billingInterval: 'one_off' | 'month' | 'year';
  isFeatured: boolean;
  stripeConfigured: boolean;
  sortOrder: number;
  features: string[];
}

/**
 * Default centrally-defined commercial catalog matching the active Stripe products.
 * Automatically overridden at runtime by active rows in `public.report_packages` when present,
 * so pricing and bundle options stay synchronised between the consumer website and app.
 */
export const DEFAULT_REPORT_PACKAGES: ReportPackage[] = [
  {
    id: 'single_check',
    name: 'Check 1 car',
    tagline: 'Best when you already have your eye on one car.',
    planTier: 'buyer_pass',
    credits: 1,
    monthlyCap: null,
    pricePence: 1999,
    currency: 'GBP',
    billingInterval: 'one_off',
    isFeatured: false,
    stripeConfigured: true,
    sortOrder: 5,
    features: [
      'Experian finance, stolen & MIAFTR write-off checks',
      'SalvageGuide UK salvage auction history & photos',
      'Auto Trader retail, private & trade valuation',
      'Full AI pre-purchase guide & estimated UK repair costs',
      'Web advert history & Gemini Vision plate matching',
      'Downloadable multi-page PDF report',
    ],
  },
  {
    id: 'bundle_2',
    name: 'Check 2 cars',
    tagline: 'Great for comparing two shortlisted options side by side (Save 15%).',
    planTier: 'buyer_pass',
    credits: 2,
    monthlyCap: null,
    pricePence: 3398,
    currency: 'GBP',
    billingInterval: 'one_off',
    isFeatured: false,
    stripeConfigured: true,
    sortOrder: 8,
    features: [
      '2 full UK vehicle credits (£16.99 per report)',
      'Experian finance, stolen & MIAFTR write-off checks',
      'SalvageGuide UK salvage auction history & photos',
      'Auto Trader retail, private & trade valuation',
      'Full AI pre-purchase guide & estimated UK repair costs',
      'Downloadable multi-page PDF report',
    ],
  },
  {
    id: 'bundle_3',
    name: 'Check 3 cars',
    tagline: 'Most flexible pack if the first car turns up a surprise (Save 25%).',
    planTier: 'buyer_pass',
    credits: 3,
    monthlyCap: null,
    pricePence: 4497,
    currency: 'GBP',
    billingInterval: 'one_off',
    isFeatured: true,
    stripeConfigured: true,
    sortOrder: 9,
    features: [
      '3 full UK vehicle credits (£14.99 per report)',
      'Experian finance, stolen & MIAFTR write-off checks',
      'SalvageGuide UK salvage auction history & photos',
      'Auto Trader retail, private & trade valuation',
      'Full AI pre-purchase guide & estimated UK repair costs',
      'Downloadable multi-page PDF report',
    ],
  },
];

export function formatGbp(pricePence: number): string {
  const pounds = pricePence / 100;
  return pounds % 1 === 0 ? `£${pounds.toFixed(0)}` : `£${pounds.toFixed(2)}`;
}

export function formatPerReport(pkg: ReportPackage): string | null {
  if (pkg.credits > 1) {
    return `${formatGbp(Math.round(pkg.pricePence / pkg.credits))} per report`;
  }
  if (pkg.monthlyCap && pkg.monthlyCap > 1) {
    return `From ${formatGbp(Math.round(pkg.pricePence / pkg.monthlyCap))} per report`;
  }
  return null;
}

interface RawPackageRow {
  id: string;
  name: string;
  tagline: string;
  plan_tier: 'buyer_pass' | 'trade_pro';
  credits: number;
  monthly_cap: number | null;
  price_pence: number;
  currency: string;
  billing_interval: 'one_off' | 'month' | 'year';
  is_featured: boolean;
  stripe_configured: boolean;
  sort_order: number;
  features: unknown;
}

export interface MultiCarBundle {
  id: Extract<CheckoutPlanId, 'single_check' | 'bundle_2' | 'bundle_3'>;
  label: string;
  count: number;
  unitPricePence: number;
  totalPricePence: number;
  compareAtPence: number | null;
  savingsPercent: number | null;
  savingsPence: number | null;
  badge?: string;
  featured?: boolean;
  subtitle: string;
}

/**
 * Consumer multi-car report bundle tiers (headline £19.99 per report):
 * - 1 car:  £19.99 each (£19.99 total)
 * - 2 cars: £16.99 each (£33.98 total, save £6.00 / 15%)
 * - 3 cars: £14.99 each (£44.97 total, save £15.00 / 25%)
 */
export const CAR_CHECK_BUNDLES: MultiCarBundle[] = [
  {
    id: 'single_check',
    label: 'Check 1 car',
    count: 1,
    unitPricePence: 1999,
    totalPricePence: 1999,
    compareAtPence: null,
    savingsPercent: null,
    savingsPence: null,
    subtitle: 'Best when you already have your eye on one car.',
  },
  {
    id: 'bundle_2',
    label: 'Check 2 cars',
    count: 2,
    unitPricePence: 1699,
    totalPricePence: 3398,
    compareAtPence: 3998,
    savingsPercent: 15,
    savingsPence: 600,
    badge: 'Save 15%',
    subtitle: 'Great for comparing two shortlisted options side by side.',
  },
  {
    id: 'bundle_3',
    label: 'Check 3 cars',
    count: 3,
    unitPricePence: 1499,
    totalPricePence: 4497,
    compareAtPence: 5997,
    savingsPercent: 25,
    savingsPence: 1500,
    badge: 'Best value · Save 25%',
    featured: true,
    subtitle: 'Most flexible pack if the first car turns up a surprise.',
  },
];

const VALID_PLAN_IDS = new Set<string>([
  'single_check',
  'buyer_pass',
  'bundle_2',
  'bundle_3',
  'bundle_5',
  'bundle_10',
  'trade_pro',
]);

export async function fetchActiveReportPackages(): Promise<ReportPackage[]> {
  if (!supabase) return DEFAULT_REPORT_PACKAGES;
  try {
    const { data, error } = await supabase
      .from('report_packages')
      .select(
        'id, name, tagline, plan_tier, credits, monthly_cap, price_pence, currency, billing_interval, is_featured, stripe_configured, sort_order, features',
      )
      .eq('is_active', true)
      .order('sort_order', { ascending: true });

    if (error || !Array.isArray(data) || data.length === 0) {
      return DEFAULT_REPORT_PACKAGES;
    }

    const mapped = (data as RawPackageRow[])
      .filter((row) => VALID_PLAN_IDS.has(row.id) && row.stripe_configured)
      .map((row) => ({
        id: row.id as CheckoutPlanId,
        name: row.name,
        tagline: row.tagline ?? '',
        planTier: row.plan_tier,
        credits: row.credits ?? 0,
        monthlyCap: row.monthly_cap ?? null,
        pricePence: row.price_pence,
        currency: row.currency || 'GBP',
        billingInterval: row.billing_interval,
        isFeatured: Boolean(row.is_featured),
        stripeConfigured: Boolean(row.stripe_configured),
        sortOrder: row.sort_order ?? 10,
        features: Array.isArray(row.features)
          ? row.features.filter((f): f is string => typeof f === 'string')
          : [],
      }));

    return mapped.length > 0 ? mapped : DEFAULT_REPORT_PACKAGES;
  } catch {
    return DEFAULT_REPORT_PACKAGES;
  }
}
