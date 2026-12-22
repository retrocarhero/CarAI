import { describe, expect, it } from 'vitest';
import {
  CAR_CHECK_BUNDLES,
  DEFAULT_REPORT_PACKAGES,
  formatGbp,
  formatPerReport,
} from '../pricingCatalog';

describe('Consumer Website Pricing Catalog', () => {
  it('formats GBP pence cleanly with or without decimals', () => {
    expect(formatGbp(1499)).toBe('£14.99');
    expect(formatGbp(4999)).toBe('£49.99');
    expect(formatGbp(3900)).toBe('£39');
    expect(formatGbp(0)).toBe('£0');
  });

  it('computes accurate per-report helper labels for bundles and subscriptions', () => {
    const bundle2 = DEFAULT_REPORT_PACKAGES.find((p) => p.id === 'bundle_2')!;
    const bundle3 = DEFAULT_REPORT_PACKAGES.find((p) => p.id === 'bundle_3')!;
    expect(bundle2.credits).toBe(2);
    expect(formatPerReport(bundle2)).toBe('£16.99 per report');
    expect(bundle3.credits).toBe(3);
    expect(formatPerReport(bundle3)).toBe('£14.99 per report');
    expect(
      formatPerReport({
        ...bundle3,
        id: 'trade_pro',
        planTier: 'trade_pro',
        credits: 0,
        monthlyCap: 40,
        pricePence: 4999,
        billingInterval: 'month',
      }),
    ).toBe('From £1.25 per report');
  });

  it('exposes accurate Check 1 / 2 / 3 car bundle totals and savings', () => {
    expect(CAR_CHECK_BUNDLES.map((b) => [b.count, b.unitPricePence, b.totalPricePence])).toEqual([
      [1, 1999, 1999],
      [2, 1699, 3398],
      [3, 1499, 4497],
    ]);
    expect(CAR_CHECK_BUNDLES[1]?.savingsPence).toBe(600);
    expect(CAR_CHECK_BUNDLES[2]?.savingsPence).toBe(1500);
  });

  it('exposes only Stripe-configured active default packages', () => {
    expect(DEFAULT_REPORT_PACKAGES.length).toBeGreaterThanOrEqual(2);
    for (const pkg of DEFAULT_REPORT_PACKAGES) {
      expect(pkg.stripeConfigured).toBe(true);
      expect(pkg.currency).toBe('GBP');
      expect(pkg.features.length).toBeGreaterThan(0);
    }
  });
});
