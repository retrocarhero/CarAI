import { describe, expect, it } from 'vitest';
import {
  calculateTradeUnitEconomics,
  CURRENT_ESTIMATED_COST_PENCE,
  DEFAULT_MIN_MARGIN_BPS,
  ENHANCED_ESTIMATED_COST_PENCE,
  formatPence,
  formatVerificationStatus,
  PROVISIONAL_TRADE_PACKAGES,
  type DealerVerificationStatus,
} from '../tradeCatalog';

describe('B2B Trade Platform — unit economics & catalog safety', () => {
  it('keeps all provisional packages non-purchasable by default', () => {
    expect(PROVISIONAL_TRADE_PACKAGES).toHaveLength(5);
    for (const pkg of PROVISIONAL_TRADE_PACKAGES) {
      expect(pkg.status).toBe('provisional');
      expect(pkg.is_purchasable).toBe(false);
      expect(pkg.is_visible_public).toBe(true);
      expect(pkg.currency).toBe('GBP');
      expect(pkg.credits).toBeGreaterThan(0);
    }

    const payg = PROVISIONAL_TRADE_PACKAGES.filter((p) => p.package_type === 'payg_bundle');
    const subs = PROVISIONAL_TRADE_PACKAGES.filter((p) => p.package_type === 'subscription');
    expect(payg).toHaveLength(3);
    expect(subs).toHaveLength(2);
    for (const p of payg) expect(p.credit_expiry_days).toBe(180);
    for (const s of subs) expect(s.credit_expiry_days).toBe(30);
  });

  it('matches the founder-proposed provisional pricing matrix (ex VAT)', () => {
    const byId = Object.fromEntries(PROVISIONAL_TRADE_PACKAGES.map((p) => [p.id, p]));
    expect(byId.trade_payg_10?.price_ex_vat_pence).toBe(8490);
    expect(byId.trade_payg_30?.price_ex_vat_pence).toBe(22470);
    expect(byId.trade_payg_100?.price_ex_vat_pence).toBe(69900);
    expect(byId.trade_sub_10?.price_ex_vat_pence).toBe(7490);
    expect(byId.trade_sub_30?.price_ex_vat_pence).toBe(20970);
  });

  it('passes the 40% contribution margin floor on all 5 provisional tiers at £2.95 cost', () => {
    expect(CURRENT_ESTIMATED_COST_PENCE).toBe(295);
    expect(DEFAULT_MIN_MARGIN_BPS).toBe(4000);

    const expected: Record<string, { perReport: number; minMargin: number }> = {
      trade_payg_10: { perReport: 849, minMargin: 65.2 },
      trade_payg_30: { perReport: 749, minMargin: 60.6 },
      trade_payg_100: { perReport: 699, minMargin: 57.7 },
      trade_sub_10: { perReport: 749, minMargin: 60.6 },
      trade_sub_30: { perReport: 699, minMargin: 57.7 },
    };

    for (const pkg of PROVISIONAL_TRADE_PACKAGES) {
      const target = expected[pkg.id];
      expect(target).toBeDefined();
      if (!target) continue;
      const econ = calculateTradeUnitEconomics({
        priceExVatPence: pkg.price_ex_vat_pence,
        credits: pkg.credits,
        variableCostPerReportPence: CURRENT_ESTIMATED_COST_PENCE,
      });
      expect(econ.pricePerReportPence).toBe(target.perReport);
      expect(econ.meetsMarginFloor).toBe(true);
      expect(econ.marginPct).toBeGreaterThanOrEqual(target.minMargin);
      expect(econ.contributionPerReportPence).toBe(target.perReport - 295);
      expect(econ.totalContributionPence).toBe((target.perReport - 295) * pkg.credits);
    }
  });

  it('flags all 5 provisional tiers below the 40% floor at £5.96 enhanced cost and computes £9.94 minimum', () => {
    expect(ENHANCED_ESTIMATED_COST_PENCE).toBe(596);

    for (const pkg of PROVISIONAL_TRADE_PACKAGES) {
      const econ = calculateTradeUnitEconomics({
        priceExVatPence: pkg.price_ex_vat_pence,
        credits: pkg.credits,
        variableCostPerReportPence: ENHANCED_ESTIMATED_COST_PENCE,
      });
      expect(econ.meetsMarginFloor).toBe(false);
      expect(econ.marginPct).toBeLessThan(40);
      expect(econ.minAllowedPricePerReportPence).toBe(994); // ceil(596 / 0.6) = 994 (£9.94)
    }

    const boundaryPass = calculateTradeUnitEconomics({
      priceExVatPence: 9940,
      credits: 10,
      variableCostPerReportPence: ENHANCED_ESTIMATED_COST_PENCE,
    });
    expect(boundaryPass.pricePerReportPence).toBe(994);
    expect(boundaryPass.meetsMarginFloor).toBe(true);

    const boundaryFail = calculateTradeUnitEconomics({
      priceExVatPence: 9930,
      credits: 10,
      variableCostPerReportPence: ENHANCED_ESTIMATED_COST_PENCE,
    });
    expect(boundaryFail.meetsMarginFloor).toBe(false);
  });

  it('handles zero-price edge case safely without NaN or Infinity', () => {
    const econ = calculateTradeUnitEconomics({
      priceExVatPence: 0,
      credits: 10,
      variableCostPerReportPence: 295,
    });
    expect(econ.marginPct).toBe(0);
    expect(econ.meetsMarginFloor).toBe(false);
    expect(econ.contributionPerReportPence).toBe(-295);
  });

  it('formats pence values as GBP strings', () => {
    expect(formatPence(8490)).toBe('£84.90');
    expect(formatPence(69900)).toBe('£699.00');
    expect(formatPence(295)).toBe('£2.95');
    expect(formatPence(0)).toBe('£0.00');
  });

  it('returns distinct labels and badge classes for all 6 dealer verification statuses', () => {
    const statuses: DealerVerificationStatus[] = [
      'unverified',
      'pending_review',
      'further_info_required',
      'approved',
      'rejected',
      'suspended',
    ];
    const labels = new Set<string>();
    for (const status of statuses) {
      const formatted = formatVerificationStatus(status);
      expect(formatted.label.length).toBeGreaterThan(0);
      expect(formatted.badgeClass.length).toBeGreaterThan(0);
      labels.add(formatted.label);
    }
    expect(labels.size).toBe(6);
  });
});
