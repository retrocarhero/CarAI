export type ValuationMatchConfidence = 'high' | 'medium' | 'low';

export interface DerivativeMatchResult {
  confidence: ValuationMatchConfidence;
  reasons: string[];
}

export type OfferPriceBasis = 'private' | 'dealer' | 'auction';

export interface MaxSafeOfferComputation {
  basisRequested: OfferPriceBasis;
  basisUsed: OfferPriceBasis | 'asking';
  basisLabel: string;
  baseAmount: number | null;
  totalDeductions: number;
  maxSafeOffer: number | null;
}

export interface FaultRemediationCheck {
  mentioned: boolean;
  evidenceNote: string | null;
}

const DIESEL_DESC_RE =
  /\b(diesel|tdi|tdci|cdti|dci|hdi|bluehdi|crdi|multijet|d-4d|skyactiv-d|\d{3}d)\b/i;
const PETROL_DESC_RE = /\b(petrol|tfsi|tsi|ecoboost|vtec|vti|biturbo|\d{3}i)\b/i;
const ELECTRIC_DESC_RE = /\b(electric|bev|ev\b|e-tron|taycan|id\.\d)\b/i;

/**
 * Checks whether a valuation provider's derivative description (e.g. Auto Trader / Brego
 * `vehicleDesc`) actually matches the vehicle identified by DVLA / DVSA.
 * Prevents catastrophic mis-valuations (such as valuing an M3 as a 320d) from going unnoticed.
 */
export function evaluateValuationDerivativeMatch(input: {
  dvlaMake?: string | null;
  dvsaModel?: string | null;
  dvlaFuelType?: string | null;
  dvlaEngineCc?: number | null;
  valuationDesc?: string | null;
}): DerivativeMatchResult {
  const desc = (input.valuationDesc ?? '').trim();
  if (!desc) {
    return {
      confidence: 'medium',
      reasons: ['Valuation provider did not return a derivative description — verify exact trim.'],
    };
  }

  const reasons: string[] = [];
  const descLower = desc.toLowerCase();

  // 1. Make check
  const make = (input.dvlaMake ?? '').trim().toLowerCase();
  if (make && !descLower.includes(make)) {
    reasons.push(`Make mismatch: DVLA records "${input.dvlaMake}" but valuation is for "${desc}".`);
  }

  // 2. Fuel type check
  const fuel = (input.dvlaFuelType ?? '').trim().toLowerCase();
  if (fuel.includes('petrol') && !fuel.includes('hybrid') && DIESEL_DESC_RE.test(desc)) {
    reasons.push(`Fuel mismatch: DVLA records ${input.dvlaFuelType}, but valuation looks like a diesel derivative.`);
  } else if (fuel.includes('diesel') && PETROL_DESC_RE.test(desc) && !DIESEL_DESC_RE.test(desc)) {
    reasons.push(`Fuel mismatch: DVLA records ${input.dvlaFuelType}, but valuation looks like a petrol derivative.`);
  } else if (
    (fuel.includes('petrol') || fuel.includes('diesel')) &&
    !fuel.includes('hybrid') &&
    ELECTRIC_DESC_RE.test(desc)
  ) {
    reasons.push(`Fuel mismatch: DVLA records ${input.dvlaFuelType}, but valuation looks electric.`);
  }

  // 3. Engine displacement check (e.g. 2979cc -> 3.0L vs "2.0")
  if (typeof input.dvlaEngineCc === 'number' && input.dvlaEngineCc >= 600) {
    const dvlaLitres = input.dvlaEngineCc / 1000;
    const litreMatch = desc.match(/\b([0-6]\.\d)\b/);
    if (litreMatch?.[1]) {
      const descLitres = Number.parseFloat(litreMatch[1]);
      if (Number.isFinite(descLitres) && Math.abs(dvlaLitres - descLitres) > 0.28) {
        reasons.push(
          `Engine size mismatch: DVLA records ${input.dvlaEngineCc.toLocaleString('en-GB')}cc (~${dvlaLitres.toFixed(1)}L), but valuation shows ${descLitres.toFixed(1)}L.`,
        );
      }
    }
  }

  // 4. Key model token check (especially performance/halo models like M3, RS4, C63, GTI)
  const model = (input.dvsaModel ?? '').trim();
  if (model) {
    const tokens = model
      .toUpperCase()
      .split(/[\s/-]+/)
      .filter((t) => t.length >= 2 && !['THE', 'SERIES', 'CLASS', 'CAR'].includes(t));
    const primaryToken = tokens[0];
    if (primaryToken && !descLower.includes(primaryToken.toLowerCase())) {
      reasons.push(
        `Model mismatch: DVSA records "${model}", which does not match "${desc}".`,
      );
    }
  }

  if (reasons.length >= 2) {
    return { confidence: 'low', reasons };
  }
  if (reasons.length === 1) {
    // Any fuel, make, or engine mismatch is high-impact -> low confidence
    return { confidence: 'low', reasons };
  }

  return { confidence: 'high', reasons: [] };
}

/**
 * Computes Recommended Max Safe Offer with explicit buying-channel price basis and
 * exact arithmetic (no hidden rounding or silent retail/private averaging).
 */
export function computeMaxSafeOffer(input: {
  basis: OfferPriceBasis;
  retailValuation?: number | null;
  privateValuation?: number | null;
  tradeValuation?: number | null;
  partExchangeValuation?: number | null;
  askingPrice?: number | null;
  totalDeductions: number;
  valuationSuspended?: boolean;
}): MaxSafeOfferComputation {
  const cleanDeductions = Math.max(0, Math.round(input.totalDeductions));

  let baseAmount: number | null = null;
  let basisUsed: OfferPriceBasis | 'asking' = input.basis;
  let basisLabel = 'Private Sale';

  if (!input.valuationSuspended) {
    if (input.basis === 'dealer') {
      if (typeof input.retailValuation === 'number' && input.retailValuation > 0) {
        baseAmount = Math.round(input.retailValuation);
        basisUsed = 'dealer';
        basisLabel = 'Dealer Retail';
      }
    } else if (input.basis === 'auction') {
      const auctionVal = input.tradeValuation ?? input.partExchangeValuation ?? null;
      if (typeof auctionVal === 'number' && auctionVal > 0) {
        baseAmount = Math.round(auctionVal);
        basisUsed = 'auction';
        basisLabel = input.tradeValuation ? 'Trade / Auction Baseline' : 'Part-Exchange Baseline';
      }
    } else {
      if (typeof input.privateValuation === 'number' && input.privateValuation > 0) {
        baseAmount = Math.round(input.privateValuation);
        basisUsed = 'private';
        basisLabel = 'Private Sale';
      }
    }

    // Fallback to any available valuation only if the selected tier is missing from the supplier
    if (baseAmount === null) {
      if (typeof input.privateValuation === 'number' && input.privateValuation > 0) {
        baseAmount = Math.round(input.privateValuation);
        basisUsed = 'private';
        basisLabel = 'Private Sale';
      } else if (typeof input.retailValuation === 'number' && input.retailValuation > 0) {
        baseAmount = Math.round(input.retailValuation);
        basisUsed = 'dealer';
        basisLabel = 'Dealer Retail';
      } else if (typeof input.tradeValuation === 'number' && input.tradeValuation > 0) {
        baseAmount = Math.round(input.tradeValuation);
        basisUsed = 'auction';
        basisLabel = 'Trade / Auction Baseline';
      }
    }
  }

  // Fallback to manually entered asking price if valuation unavailable or suspended due to mismatch
  if (baseAmount === null && typeof input.askingPrice === 'number' && input.askingPrice > 0) {
    baseAmount = Math.round(input.askingPrice);
    basisUsed = 'asking';
    basisLabel = 'Seller Asking Price';
  }

  const maxSafeOffer =
    baseAmount !== null ? Math.max(0, baseAmount - cleanDeductions) : null;

  return {
    basisRequested: input.basis,
    basisUsed,
    basisLabel,
    baseAmount,
    totalDeductions: cleanDeductions,
    maxSafeOffer,
  };
}

/**
 * Checks whether OSINT history (e.g. a build thread or advert) mentions preventative
 * remediation for a known high-risk fault, so the offer calculator can explain clearly
 * why a reserve is excluded by default instead of hiding it without explanation.
 */
export function detectPriorFaultRemediation(
  faultComponent: string,
  osintTexts: string[],
): FaultRemediationCheck {
  const combined = osintTexts.filter(Boolean).join(' ');
  if (!combined) return { mentioned: false, evidenceNote: null };

  const compLower = faultComponent.toLowerCase();
  const remediationVerbRe =
    /\b(upgrade|upgraded|capture plate|4-pin|replaced|replacement|fitted|done|preventative|renewed|rebuilt|overhauled)\b/i;

  const isTimingOrCrank = /timing|crank\s?hub|chain|wet\s?belt|valvetrain/.test(compLower);
  if (isTimingOrCrank) {
    const matchText = osintTexts.find(
      (t) =>
        /(crank\s?hub|timing\s?(chain|belt)|wet\s?belt|capture\s?plate)/i.test(t) &&
        remediationVerbRe.test(t),
    );
    if (matchText) {
      if (/crank\s?hub/i.test(matchText)) {
        return {
          mentioned: true,
          evidenceNote:
            'Excluded by default: forum/history notes a preventative crank hub upgrade — verify the specialist invoice, or tap to include this reserve.',
        };
      }
      return {
        mentioned: true,
        evidenceNote:
          'Excluded by default: history mentions prior timing work — verify the invoice, or tap to include this reserve.',
      };
    }
  }

  // Generic keyword check for other faults
  const keyWords = compLower
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !['assembly', 'system', 'fault', 'risk', 'high'].includes(w));
  if (keyWords.length > 0) {
    const matchText = osintTexts.find(
      (t) => keyWords.some((kw) => t.toLowerCase().includes(kw)) && remediationVerbRe.test(t),
    );
    if (matchText) {
      return {
        mentioned: true,
        evidenceNote:
          'Excluded by default: history mentions prior preventative work on this item — verify invoice, or tap to include.',
      };
    }
  }

  return { mentioned: false, evidenceNote: null };
}
