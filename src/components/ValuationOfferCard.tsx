import { useMemo, useState, type FC } from 'react';
import {
  AlertCircle,
  BadgePoundSterling,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Lock,
  MessageCircle,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { ScanBatchItem } from '../types/plateIntel';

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

export const ValuationOfferCard: FC<ValuationOfferCardProps> = ({
  item,
  canAccessPaid,
  onUnlock,
  onRetryProvenance,
  onRevalueMileage,
}) => {
  const [askingPriceRaw, setAskingPriceRaw] = useState('');
  const [actualMileageRaw, setActualMileageRaw] = useState('');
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

  // Baseline fair market benchmark: Auto Trader Private / Retail midpoint, or Private value
  const fairMarketBaseline = useMemo(() => {
    if (!valuation) return null;
    if (valuation.retailValuation && valuation.privateValuation) {
      return Math.round((valuation.retailValuation + valuation.privateValuation) / 2);
    }
    return (
      valuation.privateValuation ??
      valuation.retailValuation ??
      valuation.tradeValuation ??
      null
    );
  }, [valuation]);

  // Auto-derive realistic UK repair & risk deductions from MOT advisories, write-off/salvage, and AI guide
  const deductions = useMemo<DeductionLine[]>(() => {
    const lines: DeductionLine[] = [];

    // 1. Insurance Write-Off or Salvage Discount (~25% of retail/asking if Cat S/N)
    const writeOffCat = prov?.writeOffItems[0]?.category;
    const hasSalvage = Boolean(item.salvageData?.salvageFound && !item.salvageData.sandboxMode);
    const hasWriteOff = Boolean(writeOffCat && !item.provenanceData?.sandboxMode);
    const refValue = fairMarketBaseline ?? askingPrice ?? 0;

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

    // 4. Paid AI Buying Guide High-Risk Faults (when unlocked)
    if (fullGuide?.known_model_faults?.length) {
      fullGuide.known_model_faults
        .filter((f) => f.severity === 'High')
        .slice(0, 2)
        .forEach((fault, idx) => {
          const mid = parseMidpointGbp(fault.est_uk_repair_cost_gbp);
          if (mid) {
            lines.push({
              id: `guide-fault-${idx}`,
              label: `${fault.component} (High-Risk Reserve)`,
              reason: `Est. UK repair ${fault.est_uk_repair_cost_gbp}`,
              amount: mid,
              defaultEnabled: false, // Optional toggle so buyer decides if already serviced
            });
          }
        });
    }

    return lines;
  }, [
    prov,
    item.salvageData,
    item.provenanceData?.sandboxMode,
    fairMarketBaseline,
    askingPrice,
    dvla?.motStatus,
    dvsa?.motTests,
    fullGuide?.known_model_faults,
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

  // Compute recommended Max Safe Offer
  const anchorPrice = fairMarketBaseline ?? askingPrice;
  const maxSafeOffer = useMemo(() => {
    if (!anchorPrice) return null;
    const raw = anchorPrice - totalDeductions;
    return Math.max(250, Math.round(raw / 50) * 50);
  }, [anchorPrice, totalDeductions]);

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
    const targetText = maxSafeOffer ? formatGbp(maxSafeOffer) : 'a realistic cash figure';

    const lines = [
      `Hi, I'm interested in your ${carName} and have run a full history & market check on it.`,
    ];
    if (valuation?.privateValuation && askingPrice) {
      lines.push(
        `Current UK market value for the mileage is around ${formatGbp(valuation.privateValuation)} private / ${formatGbp(valuation.retailValuation ?? valuation.privateValuation)} retail.`,
      );
    }
    if (reasons.length > 0) {
      lines.push(`Allowing for ${reasons.join(', ')}, I'd need to factor those costs in.`);
    }
    lines.push(
      `If everything checks out on viewing, I can move quickly at ${targetText}. Would you be open to that?`,
    );
    return lines.join(' ');
  }, [vehicleTitle, item.candidate.formatted, activeDeductions, maxSafeOffer, valuation, askingPrice]);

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
                ? `${valuation.provider} live market values at ${valuation.mileageUsed.toLocaleString()} mi`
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

      {/* Auto Trader Valuation Grid or Locked Teaser */}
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
          Fetching official Auto Trader Retail, Private &amp; Trade valuations…
        </div>
      ) : valuation ? (
        <div className="space-y-2.5">
          {valuation.vehicleDesc && (
            <p className="text-xs font-semibold text-slate-600">{valuation.vehicleDesc}</p>
          )}
          {valuation.mileageAssumed && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-950">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                <strong>Assumed mileage ({valuation.mileageUsed.toLocaleString('en-GB')} mi):</strong>{' '}
                No MOT odometer reading was available. Enter the car&apos;s real mileage below to
                re-calculate an accurate valuation.
              </span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: 'Dealer Retail', value: valuation.retailValuation, highlight: true },
              { label: 'Private Sale', value: valuation.privateValuation, highlight: false },
              { label: 'Part-Exchange', value: valuation.partExchangeValuation, highlight: false },
              { label: 'Trade Baseline', value: valuation.tradeValuation, highlight: false },
            ].map((tile) => (
              <div
                key={tile.label}
                className={`rounded-xl border p-3 ${
                  tile.highlight
                    ? 'border-blue-200 bg-blue-50/60'
                    : 'border-slate-200/80 bg-slate-50/70'
                }`}
              >
                <div className="text-[11px] font-medium text-slate-500">{tile.label}</div>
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
            Live Auto Trader valuations are paused on real plates in Sandbox Mode (test plate:{' '}
            <span className="font-mono font-bold">AB21 ABC</span>). Enter the seller&apos;s asking
            price below to use the repair-adjusted offer calculator right now.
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

      {/* Interactive Asking Price + Max Safe Offer Calculator */}
      <div className="rounded-2xl border border-slate-200/90 bg-slate-50/70 p-4 space-y-3.5">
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
                  valuation?.retailValuation
                    ? `e.g. ${valuation.retailValuation.toLocaleString('en-GB')}`
                    : 'Enter advert price e.g. 8,995'
                }
                className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-7 pr-3 font-mono text-sm font-bold text-slate-900 placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-3 focus:ring-blue-600/15"
              />
            </div>
          </div>

          {maxSafeOffer !== null && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 sm:text-right">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                Recommended Max Safe Offer
              </div>
              <div className="font-mono text-xl font-extrabold text-emerald-950">
                {formatGbp(maxSafeOffer)}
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
                  Asking price is {formatGbp(overpayDelta)} above your repair-adjusted safe offer —
                  negotiate down.
                </span>
              </>
            ) : overpayDelta < -250 ? (
              <>
                <TrendingDown className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>
                  Strong value — priced {formatGbp(Math.abs(overpayDelta))} below your safe offer
                  ceiling.
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-600" />
                <span>Fairly priced — within £250 of your repair-adjusted benchmark.</span>
              </>
            )}
          </div>
        )}

        {/* Toggleable Repair & Advisory Deductions */}
        {deductions.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
              <span>Repair &amp; Risk Deductions (tap to toggle)</span>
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
                    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                      enabled
                        ? 'border-slate-200 bg-white text-slate-900'
                        : 'border-slate-100 bg-slate-100/60 text-slate-400 line-through'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold">{line.label}</div>
                      <div className="text-[11px] text-slate-500 no-underline">{line.reason}</div>
                    </div>
                    <span className="shrink-0 font-mono text-xs font-extrabold text-rose-700">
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
