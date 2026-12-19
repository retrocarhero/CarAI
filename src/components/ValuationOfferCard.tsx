import { useMemo, useState, type FC } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BadgePoundSterling,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Lock,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { ScanBatchItem } from '../types/plateIntel';
import {
  computeMaxSafeOffer,
  detectPriorFaultRemediation,
  evaluateValuationDerivativeMatch,
  type OfferPriceBasis,
} from '../lib/valuationMatch';

interface ValuationOfferCardProps {
  item: ScanBatchItem;
  canAccessPaid: boolean;
  onUnlock: () => void;
  onRetryProvenance: (itemId: string) => void;
  onRevalueMileage: (itemId: string, actualMileage: number) => void;
}

interface DeductionLine {
  id: string;
  label: string;
  reason: string;
  statusTag?: string;
  amount: number;
  defaultEnabled: boolean;
}

function parseMidpointGbp(rangeText: string): number | null {
  const nums = Array.from(rangeText.matchAll(/£?\s*([\d,]{2,6})/g))
    .map((m) => Number.parseInt(m[1]!.replace(/,/g, ''), 10))
    .filter((n) => Number.isFinite(n) && n >= 50 && n <= 25_000);
  if (nums.length === 0) return null;
  if (nums.length === 1) return nums[0]!;
  return Math.round((nums[0]! + nums[1]!) / 2);
}

function formatGbp(amount: number): string {
  return `£${Math.max(0, Math.round(amount)).toLocaleString('en-GB')}`;
}

const BASIS_OPTIONS: Array<{ id: OfferPriceBasis; label: string; sub: string }> = [
  { id: 'private', label: 'Private seller', sub: 'Private Sale value' },
  { id: 'dealer', label: 'Dealer / forecourt', sub: 'Dealer Retail value' },
  { id: 'auction', label: 'Auction / trade', sub: 'Trade Baseline' },
];

export const ValuationOfferCard: FC<ValuationOfferCardProps> = ({
  item,
  canAccessPaid,
  onUnlock,
  onRetryProvenance,
  onRevalueMileage,
}) => {
  const [askingPriceRaw, setAskingPriceRaw] = useState('');
  const [actualMileageRaw, setActualMileageRaw] = useState('');
  const [priceBasis, setPriceBasis] = useState<OfferPriceBasis>('private');
  const [variantChoice, setVariantChoice] = useState<'unconfirmed' | 'confirmed' | 'wrong'>(
    'unconfirmed',
  );
  const [disabledIds, setDisabledIds] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState(false);

  const valuation = item.provenanceData?.valuation ?? null;
  const prov = item.provenanceData?.provenance ?? null;
  const dvla = item.vehicleData?.dvla ?? null;
  const dvsa = item.vehicleData?.dvsa ?? null;
  const fullGuide = item.osintData?.premium_full_guide ?? null;
  const isLoading =
    item.stages.provenance === 'running' || item.stages.provenance === 'pending';
  const showLockedTeaser = !canAccessPaid && !valuation && !isLoading;

  const askingPrice = useMemo(() => {
    const cleaned = askingPriceRaw.replace(/[^0-9]/g, '');
    if (!cleaned) return null;
    const parsed = Number.parseInt(cleaned, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, [askingPriceRaw]);

  // Derivative-level match validation between DVLA/DVSA and the valuation provider's description
  const derivativeMatch = useMemo(() => {
    if (!valuation) return null;
    return evaluateValuationDerivativeMatch({
      dvlaMake: dvla?.make ?? dvsa?.make,
      dvsaModel: dvsa?.model ?? prov?.model,
      dvlaFuelType: dvla?.fuelType ?? dvsa?.fuelType,
      dvlaEngineCc: dvla?.engineCapacity,
      valuationDesc: valuation.vehicleDesc,
    });
  }, [valuation, dvla, dvsa, prov?.model]);

  const valuationSuspended =
    variantChoice === 'wrong' ||
    (derivativeMatch?.confidence === 'low' && variantChoice !== 'confirmed');

  // Gather OSINT texts so high-risk reserves can detect documented preventative work
  const osintEvidenceTexts = useMemo(() => {
    const texts: string[] = [];
    if (item.osintData?.executiveSummary) texts.push(item.osintData.executiveSummary);
    for (const m of item.osintData?.mentions ?? []) {
      texts.push(`${m.title} ${m.snippet}`);
    }
    for (const s of item.osintData?.sightings ?? []) {
      texts.push(`${s.title} ${s.snippet}`);
    }
    for (const a of item.osintData?.adverts ?? []) {
      texts.push(`${a.title} ${a.snippet}`);
    }
    return texts;
  }, [item.osintData]);

  // Base reference for percentage-based Cat S/N write-off deduction
  const basePreview = useMemo(
    () =>
      computeMaxSafeOffer({
        basis: priceBasis,
        retailValuation: valuation?.retailValuation,
        privateValuation: valuation?.privateValuation,
        tradeValuation: valuation?.tradeValuation,
        partExchangeValuation: valuation?.partExchangeValuation,
        askingPrice,
        totalDeductions: 0,
        valuationSuspended,
      }),
    [priceBasis, valuation, askingPrice, valuationSuspended],
  );

  // Auto-derive realistic UK repair & risk deductions from MOT advisories, write-off/salvage, and AI guide
  const deductions = useMemo<DeductionLine[]>(() => {
    const lines: DeductionLine[] = [];

    // 1. Insurance Write-Off or Salvage Discount (~20–25% of base if Cat S/N)
    const writeOffCat = prov?.writeOffItems[0]?.category;
    const hasSalvage = Boolean(item.salvageData?.salvageFound && !item.salvageData.sandboxMode);
    const hasWriteOff = Boolean(writeOffCat && !item.provenanceData?.sandboxMode);
    const refValue = basePreview.baseAmount ?? askingPrice ?? 0;

    if ((hasWriteOff || hasSalvage) && refValue > 0) {
      const pct = writeOffCat === 'S' ? 0.25 : 0.2;
      lines.push({
        id: 'salvage-cat-discount',
        label: writeOffCat
          ? `Category ${writeOffCat} Write-Off Market Adjustment`
          : 'Historical Salvage Auction Market Adjustment',
        reason: 'Cat S/N and recorded salvage vehicles typically trade 20–30% below clean retail.',
        amount: Math.round((refValue * pct) / 50) * 50,
        defaultEnabled: true,
      });
    }

    // 2. Expired or Short MOT / Untaxed Allowance
    const motExpired = dvla?.motStatus?.toLowerCase() === 'not valid';
    if (motExpired) {
      lines.push({
        id: 'expired-mot',
        label: 'No Valid MOT — Test & Prep Allowance',
        reason: 'Expired MOT requires fresh test plus risk buffer for unknown failure items.',
        amount: 350,
        defaultEnabled: true,
      });
    }

    // 3. Recent MOT Advisories / Failures (from latest MOT test)
    const latestMot = dvsa?.motTests?.[0];
    if (latestMot) {
      const defectTexts = latestMot.defects.map((d) => d.text.toLowerCase()).join(' ');
      if (/corros|rust|subframe|sill|chassis/.test(defectTexts)) {
        lines.push({
          id: 'mot-corrosion',
          label: 'Recorded Corrosion / Underbody Welding',
          reason: 'Recent MOT noted corrosion/rust — budget for welding & underseal.',
          amount: 450,
          defaultEnabled: true,
        });
      }
      if (/brake|disc|pad|caliper/.test(defectTexts)) {
        lines.push({
          id: 'mot-brakes',
          label: 'Brake Discs & Pads Advisory',
          reason: 'Recent MOT noted brake wear — typical UK independent garage axle pair.',
          amount: 260,
          defaultEnabled: true,
        });
      }
      if (/tyre|tire|tread/.test(defectTexts)) {
        lines.push({
          id: 'mot-tyres',
          label: 'Replacement Tyres Allowance',
          reason: 'Recent MOT flagged tyre wear or perishing.',
          amount: 220,
          defaultEnabled: true,
        });
      }
      if (/suspension|shock|spring|bush|arm|ball joint|strut/.test(defectTexts)) {
        lines.push({
          id: 'mot-suspension',
          label: 'Suspension / Bushes Advisory',
          reason: 'Recent MOT flagged worn suspension arms, bushes, or dampers.',
          amount: 280,
          defaultEnabled: true,
        });
      }
      if (/oil leak|exhaust|dpf|emissions|cat/.test(defectTexts)) {
        lines.push({
          id: 'mot-oil-exhaust',
          label: 'Oil Leak / Exhaust / Emissions Fix',
          reason: 'Recent MOT recorded leak or emissions advisory.',
          amount: 320,
          defaultEnabled: true,
        });
      }
    }

    // 4. Paid AI Buying Guide High-Risk Faults (transparent default: ON unless prior preventative work is documented)
    if (fullGuide?.known_model_faults?.length) {
      fullGuide.known_model_faults
        .filter((f) => f.severity === 'High')
        .slice(0, 2)
        .forEach((fault, idx) => {
          const mid = parseMidpointGbp(fault.est_uk_repair_cost_gbp);
          if (mid) {
            const remediation = detectPriorFaultRemediation(fault.component, osintEvidenceTexts);
            lines.push({
              id: `guide-fault-${idx}`,
              label: `${fault.component} (High-Risk Reserve)`,
              reason: remediation.mentioned
                ? `Est. UK repair ${fault.est_uk_repair_cost_gbp}. ${remediation.evidenceNote}`
                : `Est. UK repair ${fault.est_uk_repair_cost_gbp}. Included by default because no proof of prior fix was found in history — tap to exclude if the seller provides an invoice.`,
              statusTag: remediation.mentioned
                ? 'Excluded by default · prior work cited'
                : 'Included by default · High Risk',
              amount: mid,
              defaultEnabled: !remediation.mentioned,
            });
          }
        });
    }

    return lines;
  }, [
    prov,
    item.salvageData,
    item.provenanceData?.sandboxMode,
    basePreview.baseAmount,
    askingPrice,
    dvla?.motStatus,
    dvsa?.motTests,
    fullGuide?.known_model_faults,
    osintEvidenceTexts,
  ]);

  const activeDeductions = useMemo(
    () =>
      deductions.filter((line) => {
        const override = disabledIds[line.id];
        return override === undefined ? line.defaultEnabled : !override;
      }),
    [deductions, disabledIds],
  );

  const totalDeductions = useMemo(
    () => activeDeductions.reduce((sum, l) => sum + l.amount, 0),
    [activeDeductions],
  );

  const offer = useMemo(
    () =>
      computeMaxSafeOffer({
        basis: priceBasis,
        retailValuation: valuation?.retailValuation,
        privateValuation: valuation?.privateValuation,
        tradeValuation: valuation?.tradeValuation,
        partExchangeValuation: valuation?.partExchangeValuation,
        askingPrice,
        totalDeductions,
        valuationSuspended,
      }),
    [priceBasis, valuation, askingPrice, totalDeductions, valuationSuspended],
  );

  const maxSafeOffer = offer.maxSafeOffer;
  const overpayDelta =
    askingPrice !== null && maxSafeOffer !== null ? askingPrice - maxSafeOffer : null;

  const vehicleTitle = [
    dvla?.yearOfManufacture,
    dvla?.make ?? dvsa?.make,
    dvsa?.model,
  ]
    .filter(Boolean)
    .join(' ');

  const negotiationScript = useMemo(() => {
    const carName = vehicleTitle
      ? `${vehicleTitle} (${item.candidate.formatted})`
      : item.candidate.formatted;
    const reasons = activeDeductions.map((d) => `${d.label} (~${formatGbp(d.amount)})`);
    const targetText = maxSafeOffer !== null ? formatGbp(maxSafeOffer) : 'a realistic cash figure';

    const lines = [
      `Hi, I'm interested in your ${carName} and have run a full history & market check on it.`,
    ];
    if (offer.baseAmount !== null && offer.basisUsed !== 'asking') {
      lines.push(
        `Current UK ${offer.basisLabel.toLowerCase()} benchmark for the mileage is around ${formatGbp(offer.baseAmount)}.`,
      );
    }
    if (reasons.length > 0) {
      lines.push(`Allowing for ${reasons.join(', ')}, I'd need to factor those costs in.`);
    }
    lines.push(
      `If everything checks out on viewing, I can move quickly at ${targetText}. Would you be open to that?`,
    );
    return lines.join(' ');
  }, [vehicleTitle, item.candidate.formatted, activeDeductions, maxSafeOffer, offer]);

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(negotiationScript);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const toggleLine = (line: DeductionLine) => {
    setDisabledIds((prev) => {
      const currentlyEnabled =
        prev[line.id] === undefined ? line.defaultEnabled : !prev[line.id];
      return { ...prev, [line.id]: currentlyEnabled };
    });
  };

  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(negotiationScript)}`;

  return (
    <section className="cv-card rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
            <BadgePoundSterling className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">
              True-Cost Valuation &amp; Max Safe Offer
            </h2>
            <p className="text-[11px] text-slate-500">
              {valuation
                ? `${valuation.provider} market benchmarks at ${valuation.mileageUsed.toLocaleString('en-GB')} mi`
                : 'Calculate your repair-adjusted offer & WhatsApp negotiation script'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {item.provenanceData?.sandboxMode && (
            <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 ring-1 ring-blue-200">
              Sandbox Mode
            </span>
          )}
          {valuation && (
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
              {valuation.provider}
            </span>
          )}
        </div>
      </div>

      {/* Valuation Grid or Locked Teaser */}
      {showLockedTeaser ? (
        <div className="space-y-3">
          <div
            aria-hidden="true"
            className="pointer-events-none select-none space-y-2.5 blur-[4px] opacity-75"
          >
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                ['Dealer Retail', '£11,495'],
                ['Private Sale', '£10,250'],
                ['Part-Exchange', '£8,900'],
                ['Trade Baseline', '£8,450'],
              ].map(([label, val]) => (
                <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-medium text-slate-500">{label}</div>
                  <div className="mt-1 font-mono text-base font-extrabold text-slate-900">
                    {val}
                  </div>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-900">
              Max Safe Offer Calculator + 1-Tap WhatsApp Negotiation Script
            </div>
          </div>
          <div className="flex flex-col items-stretch justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/80 p-3.5 sm:flex-row sm:items-center">
            <div className="text-xs text-slate-700">
              <strong className="text-slate-900">Don&apos;t overpay.</strong> Unlock live Auto
              Trader valuations, repair deductions &amp; WhatsApp offer script.
            </div>
            <button
              type="button"
              onClick={onUnlock}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white hover:bg-blue-700"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Unlock Valuation</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {isLoading ? (
            <div className="flex items-center gap-2 rounded-xl bg-blue-50/70 px-3.5 py-3 text-xs font-medium text-blue-700">
              <Loader2 className="h-4 w-4 animate-spin" />
              Fetching official Retail, Private &amp; Trade valuations…
            </div>
          ) : valuation ? (
            <div className="space-y-3">
              {/* Derivative match + user variant confirmation */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Matched valuation derivative
                    </div>
                    <p className="text-xs font-bold text-slate-900">
                      {valuation.vehicleDesc || vehicleTitle || item.candidate.formatted}
                    </p>
                  </div>
                  {derivativeMatch && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ring-1 ${
                        derivativeMatch.confidence === 'high'
                          ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                          : derivativeMatch.confidence === 'medium'
                            ? 'bg-amber-50 text-amber-800 ring-amber-200'
                            : 'bg-rose-50 text-rose-700 ring-rose-200'
                      }`}
                    >
                      {derivativeMatch.confidence === 'high' ? (
                        <ShieldCheck className="h-3 w-3" />
                      ) : (
                        <AlertTriangle className="h-3 w-3" />
                      )}
                      <span>
                        {derivativeMatch.confidence === 'high'
                          ? 'High variant match'
                          : derivativeMatch.confidence === 'medium'
                            ? 'Verify variant'
                            : 'Possible variant mismatch'}
                      </span>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2 text-[11px]">
                  <span className="text-slate-600">
                    Confirm this is your exact variant (engine, gearbox &amp; trim):
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setVariantChoice('confirmed')}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                        variantChoice === 'confirmed'
                          ? 'bg-emerald-600 text-white'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:text-emerald-800'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                      <span>Exact variant</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setVariantChoice('wrong')}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                        variantChoice === 'wrong'
                          ? 'bg-amber-600 text-white'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-amber-50 hover:text-amber-900'
                      }`}
                    >
                      <span>Wrong variant?</span>
                    </button>
                  </div>
                </div>

                {valuationSuspended && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div className="space-y-1">
                      <p className="font-bold">
                        Valuation benchmark paused — confirm the exact variant before relying on
                        these figures.
                      </p>
                      {derivativeMatch?.reasons.length ? (
                        <ul className="list-disc pl-4 text-[11px] text-amber-900">
                          {derivativeMatch.reasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-[11px] text-amber-900">
                          You flagged this derivative as inaccurate. Enter the seller&apos;s asking
                          price below to calculate repair deductions manually.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {valuation.mileageAssumed && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-950">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    <strong>
                      Assumed mileage ({valuation.mileageUsed.toLocaleString('en-GB')} mi):
                    </strong>{' '}
                    No MOT odometer reading was available. Enter the car&apos;s real mileage below
                    to re-calculate an accurate valuation.
                  </span>
                </div>
              )}

              <div
                className={`grid grid-cols-2 gap-2 sm:grid-cols-4 ${
                  valuationSuspended ? 'opacity-50' : ''
                }`}
              >
                {[
                  {
                    label: 'Dealer Retail',
                    value: valuation.retailValuation,
                    active: !valuationSuspended && offer.basisUsed === 'dealer',
                  },
                  {
                    label: 'Private Sale',
                    value: valuation.privateValuation,
                    active: !valuationSuspended && offer.basisUsed === 'private',
                  },
                  {
                    label: 'Part-Exchange',
                    value: valuation.partExchangeValuation,
                    active: false,
                  },
                  {
                    label: 'Trade Baseline',
                    value: valuation.tradeValuation,
                    active: !valuationSuspended && offer.basisUsed === 'auction',
                  },
                ].map((tile) => (
                  <div
                    key={tile.label}
                    className={`rounded-xl border p-3 transition-colors ${
                      tile.active
                        ? 'border-blue-400 bg-blue-50/80 ring-1 ring-blue-200'
                        : 'border-slate-200/80 bg-slate-50/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-slate-500">
                      <span>{tile.label}</span>
                      {tile.active && (
                        <span className="rounded bg-blue-600 px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                          Base
                        </span>
                      )}
                    </div>
                    <div className="mt-1 font-mono text-base font-extrabold text-slate-900">
                      {tile.value !== null ? formatGbp(tile.value) : '—'}
                    </div>
                  </div>
                ))}
              </div>

              {/* Adjust Mileage & Re-Value */}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <input
                  type="text"
                  inputMode="numeric"
                  value={actualMileageRaw}
                  onChange={(e) => setActualMileageRaw(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder={`Adjust mileage (currently ${valuation.mileageUsed.toLocaleString('en-GB')} mi)`}
                  className="h-9 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-800 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!actualMileageRaw || Number.parseInt(actualMileageRaw, 10) <= 0}
                  onClick={() => {
                    const parsed = Number.parseInt(actualMileageRaw, 10);
                    if (Number.isFinite(parsed) && parsed > 0) {
                      onRevalueMileage(item.id, parsed);
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-40"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Re-Value</span>
                </button>
              </div>
            </div>
          ) : item.provenanceData?.sandboxBlockedRealPlate ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/60 px-3.5 py-2.5 text-xs text-slate-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
              <span>
                Live valuations are paused on real plates in Sandbox Mode (test plate:{' '}
                <span className="font-mono font-bold">AB21 ABC</span>). Enter the seller&apos;s
                asking price below to use the repair-adjusted offer calculator right now.
              </span>
            </div>
          ) : item.provenanceError ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
              <span className="truncate">{item.provenanceError}</span>
              <button
                type="button"
                onClick={() => onRetryProvenance(item.id)}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-amber-600 px-2.5 font-bold text-white hover:bg-amber-700"
              >
                <RefreshCw className="h-3 w-3" />
                Retry
              </button>
            </div>
          ) : null}

          {/* Interactive Asking Price + Buying Channel + Max Safe Offer Calculator */}
          <div className="rounded-2xl border border-slate-200/90 bg-slate-50/70 p-4 space-y-3.5">
            {/* Explicit Price Basis Selector */}
            {valuation && !valuationSuspended && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Where are you buying from? (Price basis)
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {BASIS_OPTIONS.map((opt) => {
                    const active = priceBasis === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPriceBasis(opt.id)}
                        className={`cursor-pointer rounded-xl border px-2.5 py-2 text-left transition-colors ${
                          active
                            ? 'border-[#0057FF] bg-[#EEF4FF] text-[#0057FF]'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-extrabold">{opt.label}</div>
                        <div
                          className={`text-[10px] ${active ? 'text-blue-700' : 'text-slate-500'}`}
                        >
                          {opt.sub}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex-1">
                <label
                  htmlFor={`asking-price-${item.id}`}
                  className="block text-[11px] font-bold uppercase tracking-wide text-slate-500"
                >
                  Seller&apos;s Asking Price (£)
                </label>
                <div className="relative mt-1">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm font-bold text-slate-400">
                    £
                  </span>
                  <input
                    id={`asking-price-${item.id}`}
                    type="text"
                    inputMode="numeric"
                    value={askingPriceRaw}
                    onChange={(e) => setAskingPriceRaw(e.target.value.replace(/[^0-9,]/g, ''))}
                    placeholder={
                      offer.baseAmount
                        ? `e.g. ${offer.baseAmount.toLocaleString('en-GB')}`
                        : 'Enter advert price e.g. 34,950'
                    }
                    className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-7 pr-3 font-mono text-sm font-bold text-slate-900 placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-3 focus:ring-blue-600/15"
                  />
                </div>
              </div>

              {maxSafeOffer !== null && offer.baseAmount !== null && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 sm:text-right">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                    Recommended Max Safe Offer
                  </div>
                  <div className="font-mono text-xl font-extrabold text-emerald-950">
                    {formatGbp(maxSafeOffer)}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] font-semibold text-emerald-800">
                    {offer.basisLabel} ({formatGbp(offer.baseAmount)}) −{' '}
                    {formatGbp(offer.totalDeductions)} = {formatGbp(maxSafeOffer)}
                  </div>
                </div>
              )}
            </div>

            {/* Deal Verdict Banner when user enters Asking Price */}
            {overpayDelta !== null && (
              <div
                className={`flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold ${
                  overpayDelta > 250
                    ? 'bg-rose-50 text-rose-800 ring-1 ring-rose-200'
                    : overpayDelta < -250
                      ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                      : 'bg-blue-50 text-blue-800 ring-1 ring-blue-200'
                }`}
              >
                {overpayDelta > 250 ? (
                  <>
                    <TrendingUp className="h-4 w-4 shrink-0 text-rose-600" />
                    <span>
                      Asking price is {formatGbp(overpayDelta)} above your {offer.basisLabel.toLowerCase()}{' '}
                      repair-adjusted ceiling — negotiate down.
                    </span>
                  </>
                ) : overpayDelta < -250 ? (
                  <>
                    <TrendingDown className="h-4 w-4 shrink-0 text-emerald-600" />
                    <span>
                      Strong value — priced {formatGbp(Math.abs(overpayDelta))} below your{' '}
                      {offer.basisLabel.toLowerCase()} safe offer ceiling.
                    </span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-600" />
                    <span>
                      Fairly priced — within £250 of your {offer.basisLabel.toLowerCase()}{' '}
                      repair-adjusted benchmark.
                    </span>
                  </>
                )}
              </div>
            )}

            {/* Toggleable Repair & Advisory Deductions */}
            {deductions.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                  <span>Repair &amp; Risk Deductions (tap any item to include/exclude)</span>
                  <span className="font-mono text-rose-700">−{formatGbp(totalDeductions)}</span>
                </div>
                <div className="space-y-1.5">
                  {deductions.map((line) => {
                    const enabled =
                      disabledIds[line.id] === undefined
                        ? line.defaultEnabled
                        : !disabledIds[line.id];
                    return (
                      <button
                        key={line.id}
                        type="button"
                        onClick={() => toggleLine(line)}
                        className={`flex w-full cursor-pointer items-start justify-between gap-3 rounded-xl border px-3 py-2.5 text-left text-xs transition-colors ${
                          enabled
                            ? 'border-slate-200 bg-white text-slate-900'
                            : 'border-slate-200/70 bg-slate-100/70 text-slate-600'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`font-bold ${
                                enabled ? 'text-slate-900' : 'text-slate-500 line-through'
                              }`}
                            >
                              {line.label}
                            </span>
                            {line.statusTag && (
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  enabled
                                    ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                                    : 'bg-slate-200/80 text-slate-700'
                                }`}
                              >
                                {enabled ? line.statusTag : 'Excluded · tap to include'}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] leading-relaxed text-slate-600">
                            {line.reason}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 font-mono text-xs font-extrabold ${
                            enabled ? 'text-rose-700' : 'text-slate-400 line-through'
                          }`}
                        >
                          −{formatGbp(line.amount)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 1-Tap WhatsApp / SMS Negotiation Script */}
            {(maxSafeOffer !== null || askingPrice !== null) && (
              <div className="space-y-2 border-t border-slate-200/80 pt-3">
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Ready-to-Send Negotiation Message
                </div>
                <p className="rounded-xl border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-700">
                  {negotiationScript}
                </p>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white shadow-xs hover:bg-emerald-700"
                  >
                    <MessageCircle className="h-4 w-4" />
                    <span>Send via WhatsApp</span>
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyScript}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    {copied ? (
                      <>
                        <Check className="h-4 w-4 text-emerald-600" />
                        <span className="text-emerald-700">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        <span>Copy Script</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
};
