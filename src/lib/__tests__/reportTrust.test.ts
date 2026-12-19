import { describe, expect, it } from 'vitest';
import {
  computeMaxSafeOffer,
  detectPriorFaultRemediation,
  evaluateValuationDerivativeMatch,
} from '../valuationMatch';
import { fetchVehicleProvenance } from '../vehicleProvenance';
import { getMockVehicleOsint } from '../mockFixtures';

describe('Report trust & valuation accuracy safeguards', () => {
  it('flags a 320d diesel valuation on a 2017 BMW M3 (2979cc petrol) as a low-confidence mismatch', () => {
    const res = evaluateValuationDerivativeMatch({
      dvlaMake: 'BMW',
      dvsaModel: 'M3 COMPETITION',
      dvlaFuelType: 'PETROL',
      dvlaEngineCc: 2979,
      valuationDesc: 'BMW 3 Series 2.0 320d M Sport Auto',
    });
    expect(res.confidence).toBe('low');
    expect(res.reasons.length).toBeGreaterThanOrEqual(2);
    expect(res.reasons.join(' ')).toMatch(/Fuel mismatch/i);
    expect(res.reasons.join(' ')).toMatch(/Engine size mismatch/i);
    expect(res.reasons.join(' ')).toMatch(/Model mismatch/i);
  });

  it('passes an exact 2017 BMW M3 Competition valuation with high confidence', async () => {
    const mock = await fetchVehicleProvenance('YN67KXF', 46820, { mode: 'mock' });
    expect(mock.valuation?.vehicleDesc).toContain('M3');
    expect(mock.valuation?.retailValuation).toBe(36495);
    expect(mock.valuation?.privateValuation).toBe(33950);
    expect(mock.valuation?.tradeValuation).toBe(30400);

    const match = evaluateValuationDerivativeMatch({
      dvlaMake: 'BMW',
      dvsaModel: 'M3 COMPETITION',
      dvlaFuelType: 'PETROL',
      dvlaEngineCc: 2979,
      valuationDesc: mock.valuation?.vehicleDesc,
    });
    expect(match.confidence).toBe('high');
    expect(match.reasons).toHaveLength(0);
  });

  it('computes Max Safe Offer with exact arithmetic and explicit buying-channel price basis', () => {
    const privateOffer = computeMaxSafeOffer({
      basis: 'private',
      retailValuation: 36495,
      privateValuation: 33950,
      tradeValuation: 30400,
      totalDeductions: 220,
    });
    expect(privateOffer.basisLabel).toBe('Private Sale');
    expect(privateOffer.baseAmount).toBe(33950);
    expect(privateOffer.maxSafeOffer).toBe(33730); // 33950 - 220 = 33730 exact

    const dealerOffer = computeMaxSafeOffer({
      basis: 'dealer',
      retailValuation: 36495,
      privateValuation: 33950,
      tradeValuation: 30400,
      totalDeductions: 220,
    });
    expect(dealerOffer.basisLabel).toBe('Dealer Retail');
    expect(dealerOffer.baseAmount).toBe(36495);
    expect(dealerOffer.maxSafeOffer).toBe(36275); // 36495 - 220 = 36275 exact

    const auctionOffer = computeMaxSafeOffer({
      basis: 'auction',
      retailValuation: 36495,
      privateValuation: 33950,
      tradeValuation: 30400,
      totalDeductions: 220,
    });
    expect(auctionOffer.basisLabel).toBe('Trade / Auction Baseline');
    expect(auctionOffer.baseAmount).toBe(30400);
    expect(auctionOffer.maxSafeOffer).toBe(30180); // 30400 - 220 = 30180 exact
  });

  it('separates Collecting Cars enthusiast auction from salvage auctions on YN67KXF while keeping Copart as Salvage Auction', () => {
    const m3Osint = getMockVehicleOsint('YN67KXF', true);
    const collectingCars = m3Osint.adverts?.find((a) => a.url.includes('collectingcars'));
    expect(collectingCars).toBeDefined();
    expect(collectingCars?.status).toBe('Enthusiast / Retail Auction');
    expect(collectingCars?.status).not.toContain('Salvage');

    const golfOsint = getMockVehicleOsint('BD15VTR', false);
    const copart = golfOsint.adverts?.find((a) => a.url.includes('copart'));
    expect(copart).toBeDefined();
    expect(copart?.status).toBe('Salvage Auction');
  });

  it('detects documented crank hub upgrade on YN67KXF and explains why reserve defaults off, while keeping undocumented faults enabled', () => {
    const m3Osint = getMockVehicleOsint('YN67KXF', true);
    const texts = [
      m3Osint.executiveSummary,
      ...(m3Osint.mentions ?? []).map((m) => `${m.title} ${m.snippet}`),
    ];
    const crankHubCheck = detectPriorFaultRemediation('S55 Crank Hub / Timing Drive', texts);
    expect(crankHubCheck.mentioned).toBe(true);
    expect(crankHubCheck.evidenceNote).toMatch(/crank hub upgrade/i);

    const noEvidenceCheck = detectPriorFaultRemediation('Timing / Valvetrain Assembly', [
      'Clean family hatchback with stamped dealer service book.',
    ]);
    expect(noEvidenceCheck.mentioned).toBe(false);
    expect(noEvidenceCheck.evidenceNote).toBeNull();
  });
});
