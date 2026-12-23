import { lazy, Suspense, useMemo, useState, type FC } from 'react';
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FileWarning,
  Gauge,
  Globe,
  History,
  Info,
  Loader2,
  PoundSterling,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
  TrendingDown,
  Wrench,
} from 'lucide-react';
import type {
  ApiMode,
  RetailStreamStatus,
  ScanBatchItem,
} from '../types/plateIntel';
import { computeUnifiedVerdict } from '../lib/vehicleVerdict';
import { computeVehicleInsights } from '../lib/vehicleInsights';
import { exportBrandedPdfReport } from '../lib/pdfReport';
import { UkPlateBadge } from './UkPlateBadge';
import {
  AnnualOwnershipCostChart,
  ComparablePricingStrip,
  DepreciationForecastChart,
  HistoricalPriceChart,
  UnifiedMileageServiceChart,
} from './RetailReportCharts';

const LazyViewingCopilotCard = lazy(() =>
  import('./ViewingCopilotCard').then((m) => ({ default: m.ViewingCopilotCard })),
);

export type RetailReportSectionId =
  | 'overview'
  | 'history'
  | 'mileage_service'
  | 'adverts'
  | 'valuation'
  | 'specification'
  | 'ownership'
  | 'ai_advice';

const SECTIONS: Array<{ id: RetailReportSectionId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'history', label: 'History & Provenance' },
  { id: 'mileage_service', label: 'Mileage & Service' },
  { id: 'adverts', label: 'Historical Adverts' },
  { id: 'valuation', label: 'Valuation & Market' },
  { id: 'specification', label: 'Spec & Equipment' },
  { id: 'ownership', label: 'Ownership Costs' },
  { id: 'ai_advice', label: 'AI Buying Advice' },
];

export interface EnhancedRetailReportProps {
  item: ScanBatchItem;
  apiMode: ApiMode;
  isDemoReport?: boolean;
  isWatchlisted?: boolean;
  onToggleWatchlist?: (item: ScanBatchItem) => void;
  onPollServiceHistory?: () => void;
  pollingServiceHistory?: boolean;
  onRetryFailedStreams?: () => void;
}

const SourceBadge: FC<{
  kind: 'supplier' | 'web' | 'ai' | 'demo';
  label: string;
}> = ({ kind, label }) => {
  const styles =
    kind === 'supplier'
      ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
      : kind === 'web'
        ? 'bg-sky-50 text-sky-800 ring-1 ring-sky-200'
        : kind === 'demo'
          ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-300'
          : 'bg-indigo-50 text-indigo-800 ring-1 ring-indigo-200';
  const Icon = kind === 'supplier' ? Database : kind === 'web' ? Globe : kind === 'demo' ? Info : Sparkles;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${styles}`}>
      <Icon className="h-3 w-3 shrink-0" />
      <span>{label}</span>
    </span>
  );
};

function renderStatusPill(status: RetailStreamStatus | undefined, clearLabel = 'No issues recorded') {
  if (status === 'verified_clear') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200">
        <CheckCircle2 className="h-3 w-3" /> {clearLabel}
      </span>
    );
  }
  if (status === 'verified_adverse') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700 ring-1 ring-rose-200">
        <ShieldAlert className="h-3 w-3" /> Alert recorded
      </span>
    );
  }
  if (status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-bold text-sky-800 ring-1 ring-sky-200">
        <Clock className="h-3 w-3" /> Pending OEM response
      </span>
    );
  }
  if (status === 'unsupported_ev') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200">
        Not applicable (EV)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-amber-200">
      <AlertTriangle className="h-3 w-3" />{' '}
      {status === 'supplier_timeout'
        ? 'Supplier timeout'
        : status === 'not_performed'
          ? 'Not checked'
          : 'Unavailable'}
    </span>
  );
}

export const EnhancedRetailReport: FC<EnhancedRetailReportProps> = ({
  item,
  apiMode,
  isDemoReport = false,
  isWatchlisted = false,
  onToggleWatchlist,
  onPollServiceHistory,
  pollingServiceHistory = false,
  onRetryFailedStreams,
}) => {
  const [activeSection, setActiveSection] = useState<RetailReportSectionId>('overview');
  const [expandedMotIdx, setExpandedMotIdx] = useState<number | null>(0);
  const [askingPriceInput, setAskingPriceInput] = useState<string>('');
  const [pdfBusy, setPdfBusy] = useState(false);

  const dvla = item.vehicleData?.dvla ?? null;
  const dvsa = item.vehicleData?.dvsa ?? null;
  const motTests = dvsa?.motTests ?? [];
  const prov = item.provenanceData?.provenance ?? null;
  const provStatuses = item.provenanceData?.checkStatuses;
  const salvage = item.salvageData ?? null;
  const osint = item.osintData ?? null;
  const enh = item.enhancedData ?? null;
  const guide = osint?.premium_full_guide ?? null;

  const isDemo = Boolean(isDemoReport || item.vehicleData?.isDemoData || enh?.isDemoData);
  const verdict = useMemo(() => computeUnifiedVerdict(item), [item]);
  const insights = useMemo(() => computeVehicleInsights(dvla, dvsa), [dvla, dvsa]);

  // Transparent deterministic Buy Score (0-100) reflecting verified adverse markers, MOT pass rate, recalls, taxi & service completeness
  const buyScore = useMemo(() => {
    let score = 88;
    if (!prov) score -= 12;
    else {
      if (prov.stolenCount > 0 || prov.isScrapped) score -= 50;
      if (prov.financeCount > 0) score -= 22;
      if (prov.writeOffCount > 0) score -= 25;
      if (prov.highRiskCount > 0) score -= 15;
    }
    if (salvage?.salvageFound) score -= 25;
    if (enh?.taxiHistory?.isPossibleTaxi) score -= 14;
    if (enh?.recalls && enh.recalls.recallCount > 0) score -= 6;
    if (enh?.serviceHistory?.status === 'completed' && enh.serviceHistory.events.length >= 3) score += 6;
    if (typeof insights.motPassRatePct === 'number') {
      if (insights.motPassRatePct >= 90) score += 4;
      else if (insights.motPassRatePct < 65) score -= 10;
    }
    for (const rf of item.vehicleData?.redFlags ?? []) {
      if (rf.severity === 'critical') score -= 18;
      else if (rf.severity === 'warning') score -= 6;
    }
    return Math.max(10, Math.min(98, score));
  }, [prov, salvage, enh, insights.motPassRatePct, item.vehicleData?.redFlags]);

  // Unified Brego current valuation (preferring enhanced combined Brego endpoint, falling back cleanly to provenance valuation)
  const retailAvg =
    enh?.bregoValuations?.current?.retailAverage ??
    item.provenanceData?.valuation?.retailValuation ??
    null;
  const retailLow = enh?.bregoValuations?.current?.retailLow ?? null;
  const retailHigh = enh?.bregoValuations?.current?.retailHigh ?? null;
  const tradeAvg =
    enh?.bregoValuations?.current?.tradeAverage ??
    item.provenanceData?.valuation?.tradeValuation ??
    null;
  const privateEstimate =
    item.provenanceData?.valuation?.privateValuation ??
    (retailAvg && tradeAvg ? Math.round((retailAvg + tradeAvg) / 2) : null);

  const latestMotMileage = motTests.find((t) => typeof t.odometerValue === 'number')?.odometerValue ?? null;
  const vehicleTitle =
    [
      dvla?.yearOfManufacture ?? prov?.manufacturedYear,
      dvla?.make ?? dvsa?.make ?? prov?.manufacturer,
      dvsa?.model ?? prov?.model,
    ]
      .filter(Boolean)
      .join(' ') || item.candidate.formatted;

  // Derived annualised ownership cost components
  const annualSmrGbp =
    enh?.smrBudget?.totalBudgetGbp && enh.smrBudget.termMonths > 0
      ? (enh.smrBudget.totalBudgetGbp / enh.smrBudget.termMonths) * 12
      : null;
  const annualTaxGbp = enh?.annualRoadTax
    ? enh.annualRoadTax.isPremiumSupplementApplicable && enh.annualRoadTax.annualRflPremiumGbp
      ? enh.annualRoadTax.annualRflPremiumGbp
      : enh.annualRoadTax.annualRflGbp
    : null;
  const annualFuelGbp = enh?.fuelCost?.annualFuelCostGbp ?? null;
  const annualDepreciationGbp = useMemo(() => {
    const pts = enh?.bregoValuations?.forecastPoints ?? [];
    if (pts.length < 2) return null;
    const first = pts[0]?.retailAverage;
    const last = pts[pts.length - 1]?.retailAverage;
    if (typeof first !== 'number' || typeof last !== 'number' || first <= last) return null;
    const years = Math.max(1, pts.length - 1);
    return (first - last) / years;
  }, [enh?.bregoValuations?.forecastPoints]);

  // Major risks & positive findings for Overview
  const { majorRisks, positiveFindings } = useMemo(() => {
    const risks: string[] = [];
    const positives: string[] = [];

    if (prov) {
      if (prov.financeCount > 0) risks.push(`${prov.financeCount} active finance agreement(s) recorded by Experian.`);
      else positives.push('No outstanding finance recorded on Experian AutoCheck.');

      if (prov.stolenCount > 0) risks.push('Police stolen vehicle marker recorded.');
      else positives.push('No police stolen marker recorded.');

      if (prov.writeOffCount > 0) risks.push(`${prov.writeOffCount} MIAFTR insurance write-off record(s) found.`);
      else positives.push('No MIAFTR insurance write-off recorded.');
    } else {
      risks.push('Official Experian provenance check is unavailable — do not treat finance, stolen, or write-off history as clear.');
    }

    if (salvage?.salvageFound) risks.push(`${salvage.records.length} UK salvage auction record(s) found on SalvageGuide.`);
    else if (salvage?.checkStatus === 'verified_clear') positives.push('No UK salvage auction lots found on SalvageGuide.');

    if (enh?.taxiHistory?.isPossibleTaxi) risks.push('Possible prior taxi or private hire licensing record found.');
    else if (enh?.streamStatuses.taxi_history === 'verified_clear') positives.push('No taxi or private hire licensing history recorded.');

    if (enh?.recalls && enh.recalls.recallCount > 0) {
      risks.push(`${enh.recalls.recallCount} manufacturer safety recall(s) listed — confirm completion before buying.`);
    } else if (enh?.streamStatuses.combined_recalls === 'verified_clear') {
      positives.push('No open manufacturer safety recalls recorded (DVSA + SMMT).');
    }

    if (enh?.serviceHistory?.status === 'completed' && enh.serviceHistory.events.length > 0) {
      positives.push(`${enh.serviceHistory.events.length} verified manufacturer digital service event(s) retrieved.`);
    } else if (enh?.serviceHistory?.status === 'pending') {
      risks.push('Manufacturer digital service history is awaiting OEM portal callback.');
    }

    for (const rf of item.vehicleData?.redFlags ?? []) {
      if (rf.severity === 'critical' || rf.severity === 'warning') {
        risks.push(`${rf.title}: ${rf.detail}`);
      }
    }

    return { majorRisks: risks, positiveFindings: positives };
  }, [prov, salvage, enh, item.vehicleData?.redFlags]);

  // Group Solifi standard equipment by category
  const equipmentByCategory = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const eq of enh?.standardEquipment ?? []) {
      const list = map.get(eq.category) ?? [];
      list.push(eq.description);
      map.set(eq.category, list);
    }
    return [...map.entries()];
  }, [enh?.standardEquipment]);

  const parsedAskingPrice = Number.parseInt(askingPriceInput.replace(/[^0-9]/g, ''), 10);
  const askingDelta =
    Number.isFinite(parsedAskingPrice) && parsedAskingPrice > 0 && retailAvg
      ? parsedAskingPrice - retailAvg
      : null;

  const handleDownloadPdf = async () => {
    setPdfBusy(true);
    try {
      await exportBrandedPdfReport(item);
    } finally {
      setPdfBusy(false);
    }
  };

  const hasUnavailableStreams = useMemo(() => {
    if (!enh) return false;
    return Object.values(enh.streamStatuses).some((st) =>
      ['unavailable', 'supplier_timeout', 'invalid_response'].includes(st),
    );
  }, [enh]);

  return (
    <div className="space-y-6">
      {/* Top Report Header Banner */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs sm:p-7">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-4">
            <UkPlateBadge vrm={item.candidate.formatted} size="md" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                {isDemo ? (
                  <SourceBadge kind="demo" label="Illustrative Demonstration Report" />
                ) : (
                  <SourceBadge kind="supplier" label="Verified Multi-Source Retail Report" />
                )}
                {enh?.isElectricVehicle && (
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-800">
                    Electric Vehicle (BEV)
                  </span>
                )}
              </div>
              <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-slate-950 sm:text-3xl">
                {vehicleTitle}
              </h1>
              <p className="mt-1 text-xs font-medium text-slate-500 sm:text-sm">
                {[
                  enh?.technicalSpec?.trimLevel,
                  dvla?.colour ?? dvsa?.primaryColour,
                  dvla?.fuelType ?? enh?.technicalSpec?.fuelType,
                  enh?.technicalSpec?.transmission ?? prov?.transmission,
                  latestMotMileage !== null ? `${latestMotMileage.toLocaleString()} mi (latest MOT)` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>

          {/* Buy Score + Quick Actions */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-[#F4F7FC] px-4 py-2.5">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  Car AI Buy Score
                </p>
                <p className="font-display text-2xl font-extrabold text-[#0057FF]">
                  {buyScore}
                  <span className="text-sm font-bold text-slate-400">/100</span>
                </p>
              </div>
              <div className="border-l border-slate-200 pl-3 text-right">
                <p className="text-[10px] font-bold uppercase text-slate-500">Brego Retail</p>
                <p className="font-display text-lg font-extrabold text-slate-950">
                  {retailAvg ? `£${retailAvg.toLocaleString()}` : 'Unavailable'}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={pdfBusy}
              onClick={() => void handleDownloadPdf()}
              className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl bg-[#0057FF] px-4 text-xs font-extrabold text-white shadow-xs hover:bg-[#0046D5] disabled:opacity-60"
            >
              {pdfBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              <span>Export PDF</span>
            </button>

            {onToggleWatchlist && !isDemo && (
              <button
                type="button"
                onClick={() => onToggleWatchlist(item)}
                className={`inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold ${
                  isWatchlisted
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Star className={`h-4 w-4 ${isWatchlisted ? 'fill-amber-400 text-amber-500' : ''}`} />
                <span>{isWatchlisted ? 'Saved' : 'Save'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Unified Verdict Banner */}
        <div
          className={`mt-5 flex flex-wrap items-start justify-between gap-3 rounded-2xl border px-4 py-3.5 text-sm ${
            verdict.level === 'critical'
              ? 'border-rose-200 bg-rose-50 text-rose-950'
              : verdict.level === 'warning' || verdict.level === 'incomplete'
                ? 'border-amber-200 bg-amber-50 text-amber-950'
                : 'border-emerald-200 bg-emerald-50 text-emerald-950'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {verdict.level === 'critical' ? (
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            ) : verdict.level === 'warning' || verdict.level === 'incomplete' ? (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            ) : (
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            )}
            <div>
              <strong className="font-bold">{verdict.headline}:</strong> {verdict.subDetail}
            </div>
          </div>
          {hasUnavailableStreams && onRetryFailedStreams && !isDemo && (
            <button
              type="button"
              onClick={onRetryFailedStreams}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry unavailable streams
            </button>
          )}
        </div>
      </div>

      {/* Sticky 8-Section Navigation Bar */}
      <div className="sticky top-16 z-30 -mx-4 border-y border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur-md sm:mx-0 sm:rounded-2xl sm:border sm:px-3">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {SECTIONS.map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => setActiveSection(sec.id)}
              className={`shrink-0 cursor-pointer rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
                activeSection === sec.id
                  ? 'bg-[#0057FF] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-[#EEF4FF] hover:text-[#0057FF]'
              }`}
            >
              {sec.label}
            </button>
          ))}
        </div>
      </div>

      {/* ================================================================= */}
      {/* 1. VEHICLE OVERVIEW                                               */}
      {/* ================================================================= */}
      {activeSection === 'overview' && (
        <div className="space-y-6">
          {/* Headline KPI strip */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-bold uppercase text-slate-400">Brego Retail Value</p>
              <p className="mt-1.5 font-display text-2xl font-extrabold text-slate-950">
                {retailAvg ? `£${retailAvg.toLocaleString()}` : 'Unavailable'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {retailLow && retailHigh
                  ? `Range £${retailLow.toLocaleString()} – £${retailHigh.toLocaleString()}`
                  : tradeAvg
                    ? `Trade avg £${tradeAvg.toLocaleString()}`
                    : 'Valuation not returned'}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-bold uppercase text-slate-400">Provenance Checks</p>
              <p className="mt-1.5 font-display text-2xl font-extrabold text-slate-950">
                {prov
                  ? prov.financeCount + prov.stolenCount + prov.writeOffCount === 0
                    ? 'No flags'
                    : `${prov.financeCount + prov.stolenCount + prov.writeOffCount} alert(s)`
                  : 'Unconfirmed'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Experian AutoCheck · SalvageGuide · Taxi · Recalls
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-bold uppercase text-slate-400">OEM Service History</p>
              <p className="mt-1.5 font-display text-2xl font-extrabold text-slate-950">
                {enh?.serviceHistory?.status === 'completed'
                  ? `${enh.serviceHistory.events.length} records`
                  : enh?.serviceHistory?.status === 'pending'
                    ? 'Pending OEM'
                    : 'Unavailable'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {enh?.serviceHistory?.events[0]
                  ? `Latest ${enh.serviceHistory.events[0].date}`
                  : 'Manufacturer digital log'}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <p className="text-xs font-bold uppercase text-slate-400">Est. Remaining Life</p>
              <p className="mt-1.5 font-display text-2xl font-extrabold text-slate-950">
                {enh?.predictedLifespan?.yearsLeftPrediction
                  ? `${enh.predictedLifespan.yearsLeftPrediction} yrs`
                  : 'Unavailable'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {annualTaxGbp ? `VED £${Math.round(annualTaxGbp)}/yr` : 'AutoPredict & UK VED'}
              </p>
            </div>
          </div>

          {/* Major Risks vs Positive Findings */}
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-3xl border border-slate-200 bg-white p-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Key risks &amp; points to verify
                </h2>
                <SourceBadge kind="supplier" label="Verified checks + rules" />
              </div>
              {majorRisks.length === 0 ? (
                <p className="mt-4 text-sm text-emerald-700">
                  No major adverse markers were returned across the completed checks. Always
                  confirm paperwork and inspect the vehicle physically.
                </p>
              ) : (
                <ul className="mt-4 space-y-2.5 text-sm text-slate-700">
                  {majorRisks.map((r, i) => (
                    <li key={i} className="flex items-start gap-2.5 rounded-xl bg-amber-50/80 px-3.5 py-2.5 text-amber-950">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <span>{r}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Positive verified findings
                </h2>
                <SourceBadge kind="supplier" label="Verified supplier records" />
              </div>
              {positiveFindings.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500">
                  Positive checks will appear here once supplier responses complete.
                </p>
              ) : (
                <ul className="mt-4 space-y-2.5 text-sm text-slate-700">
                  {positiveFindings.map((p, i) => (
                    <li key={i} className="flex items-start gap-2.5 rounded-xl bg-emerald-50/60 px-3.5 py-2.5 text-emerald-950">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      <span>{p}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Vehicle Identification + AI Summary Verdict */}
          <div className="grid gap-5 lg:grid-cols-12">
            <div className="rounded-3xl border border-slate-200 bg-white p-6 lg:col-span-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Vehicle identification
                </h2>
                <SourceBadge kind="supplier" label="DVLA · Experian · Solifi" />
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
                {[
                  ['Registration', item.candidate.formatted],
                  ['VIN', prov?.vin ?? enh?.bregoValuations?.vin ?? 'Not disclosed'],
                  ['First registered', prov?.registrationDate ?? dvla?.monthOfFirstRegistration ?? '—'],
                  ['Fuel & gearbox', `${dvla?.fuelType ?? '—'} · ${enh?.technicalSpec?.transmission ?? prov?.transmission ?? '—'}`],
                  ['Road tax (DVLA)', dvla?.taxStatus ? `${dvla.taxStatus}${dvla.taxDueDate ? ` (due ${dvla.taxDueDate})` : ''}` : 'Unavailable'],
                  ['MOT status', dvla?.motStatus ? `${dvla.motStatus}${dvla.motExpiryDate ? ` (exp ${dvla.motExpiryDate})` : ''}` : 'Unavailable'],
                  ['Previous keepers', prov ? String(prov.keeperChangesCount) : 'Unconfirmed'],
                  ['Insurance group', enh?.technicalSpec?.insuranceGroup1To50 ?? 'Unavailable'],
                ].map(([k, v]) => (
                  <div key={k} className="border-b border-slate-100 pb-2">
                    <dt className="font-semibold text-slate-400">{k}</dt>
                    <dd className="mt-0.5 font-bold text-slate-900">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-6 lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Key AI purchase recommendations
                </h2>
                <SourceBadge kind="ai" label="AI analysis · Advisory" />
              </div>
              <p className="mt-3 text-sm font-semibold leading-relaxed text-slate-900">
                {guide?.verdict_headline || osint?.executiveSummary || 'AI analysis is tailored from verified vehicle records and never alters factual supplier checks.'}
              </p>
              <ul className="mt-4 space-y-2 text-xs text-slate-700 sm:text-sm">
                {(guide?.recommended_actions ?? guide?.negotiation_leverage ?? osint?.top_3_checks ?? [])
                  .slice(0, 4)
                  .map((rec, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#0057FF]" />
                      <span>{rec}</span>
                    </li>
                  ))}
              </ul>
              <button
                type="button"
                onClick={() => setActiveSection('ai_advice')}
                className="mt-4 cursor-pointer text-xs font-extrabold text-[#0057FF] hover:underline"
              >
                Open full AI buying guide, checklist &amp; seller questions →
              </button>
            </div>
          </div>

          {/* Data Coverage Transparency Strip */}
          {enh && (
            <div className="rounded-3xl border border-slate-200 bg-white p-6">
              <h2 className="font-display text-base font-extrabold text-slate-950">
                Data source coverage &amp; check status
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Every supplier stream is tracked individually. Missing, pending, or unavailable
                responses are never presented as clear.
              </p>
              <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  ['Experian AutoCheck', provStatuses?.finance ?? enh.streamStatuses.experian_autocheck],
                  ['SalvageGuide Auctions', salvage?.checkStatus ?? enh.streamStatuses.salvageguide],
                  ['Independent Mileage (NMR)', enh.streamStatuses.experian_mileage],
                  ['Taxi & Private Hire', enh.streamStatuses.taxi_history],
                  ['Combined Recalls (DVSA+SMMT)', enh.streamStatuses.combined_recalls],
                  ['OEM Digital Service History', enh.streamStatuses.oe_service_history],
                  ['Cazana Historical Adverts', enh.streamStatuses.cazana_previous_adverts],
                  ['Brego Current & Future Value', enh.streamStatuses.brego_valuations],
                  ['Brego Market Desirability', enh.streamStatuses.brego_desirability],
                  ['MarketCheck Comparables', enh.streamStatuses.marketcheck_comparables],
                  ['Solifi Spec, Equipment & SMR', enh.streamStatuses.solifi_technical_data],
                  ['AutoPredict Lifespan & VED', enh.streamStatuses.autopredict_lifespan],
                ].map(([label, st]) => (
                  <div
                    key={label as string}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-[#F9FBFF] px-3 py-2 text-xs"
                  >
                    <span className="font-semibold text-slate-700">{label as string}</span>
                    {renderStatusPill(st as RetailStreamStatus | undefined, 'Verified')}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* 2. VEHICLE HISTORY & PROVENANCE                                   */}
      {/* ================================================================= */}
      {activeSection === 'history' && (
        <div className="space-y-6">
          {/* Core Experian AutoCheck */}
          <div className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl font-extrabold text-slate-950">
                Finance, theft, write-offs &amp; high-risk provenance
              </h2>
              <SourceBadge kind="supplier" label="Experian AutoCheck" />
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  title: 'Outstanding Finance',
                  status: provStatuses?.finance ?? (prov ? (prov.financeCount > 0 ? 'verified_adverse' : 'verified_clear') : 'unavailable'),
                  detail: prov
                    ? prov.financeCount > 0
                      ? `${prov.financeCount} agreement(s) recorded`
                      : 'No HP, PCP or lease agreements recorded'
                    : 'Check unavailable — verify directly before paying',
                },
                {
                  title: 'Police Stolen Marker',
                  status: provStatuses?.stolen ?? (prov ? (prov.stolenCount > 0 ? 'verified_adverse' : 'verified_clear') : 'unavailable'),
                  detail: prov
                    ? prov.stolenCount > 0
                      ? 'Stolen vehicle alert active'
                      : 'No active police stolen record'
                    : 'Check unavailable',
                },
                {
                  title: 'MIAFTR Write-Off',
                  status: provStatuses?.writeOff ?? (prov ? (prov.writeOffCount > 0 ? 'verified_adverse' : 'verified_clear') : 'unavailable'),
                  detail: prov
                    ? prov.writeOffCount > 0
                      ? `${prov.writeOffCount} insurer total-loss category record(s)`
                      : 'No insurer total-loss write-off recorded'
                    : 'Check unavailable',
                },
                {
                  title: 'Scrapped / Export / Risk',
                  status: provStatuses?.highRisk ?? (prov ? (prov.isScrapped || prov.highRiskCount > 0 ? 'verified_adverse' : 'verified_clear') : 'unavailable'),
                  detail: prov
                    ? `Scrapped: ${prov.isScrapped ? 'Yes' : 'No'} · Exported: ${prov.isExported ? 'Yes' : 'No'} · High-risk: ${prov.highRiskCount}`
                    : 'Check unavailable',
                },
              ].map((card) => (
                <div key={card.title} className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                  <p className="text-xs font-bold text-slate-800">{card.title}</p>
                  <div className="mt-2">{renderStatusPill(card.status)}</div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">{card.detail}</p>
                </div>
              ))}
            </div>

            {/* Detailed finance / write-off alerts if any */}
            {prov && prov.financeItems.length > 0 && (
              <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-950">
                <p className="font-bold">Recorded finance agreements:</p>
                {prov.financeItems.map((f, i) => (
                  <p key={i} className="mt-1">
                    {f.financeCompany ?? 'Finance provider'} · {f.financeType ?? 'Agreement'} · Start{' '}
                    {f.startDate ?? '—'} · Term {f.termMonths ?? '—'}m · Ref {f.agreementNumber ?? '—'}
                  </p>
                ))}
              </div>
            )}

            {prov && prov.writeOffItems.length > 0 && (
              <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-950">
                <p className="font-bold">MIAFTR write-off records:</p>
                {prov.writeOffItems.map((w, i) => (
                  <p key={i} className="mt-1">
                    Category {w.category ?? '—'} ({w.categoryDesc ?? w.vehicleStatus ?? 'Loss'}) ·
                    Date {w.dateOfLoss ?? '—'} · Cause {w.causeOfDamage ?? '—'}
                  </p>
                ))}
              </div>
            )}

            {/* Keeper, V5C, Plate & Colour History */}
            {prov && (
              <div className="mt-5 grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-3 text-xs">
                <div>
                  <p className="font-bold uppercase text-slate-400">Keepers &amp; V5C issues</p>
                  <p className="mt-1 text-sm font-extrabold text-slate-900">
                    {prov.keeperChangesCount} previous keeper change(s)
                  </p>
                  <p className="mt-1 text-slate-600">
                    V5C dates: {prov.v5cIssueDates.length ? prov.v5cIssueDates.join(', ') : 'None listed'}
                  </p>
                </div>
                <div>
                  <p className="font-bold uppercase text-slate-400">Plate transfers</p>
                  <p className="mt-1 text-sm font-extrabold text-slate-900">
                    {prov.plateTransfersCount} transfer(s)
                  </p>
                  {prov.plateTransfers.slice(0, 3).map((pt, i) => (
                    <p key={i} className="mt-0.5 text-slate-600">
                      {pt.transferDate ?? '—'}: {pt.previousVrm ?? '—'} → {pt.currentVrm ?? '—'}
                    </p>
                  ))}
                </div>
                <div>
                  <p className="font-bold uppercase text-slate-400">Colour &amp; import status</p>
                  <p className="mt-1 text-sm font-extrabold text-slate-900">
                    {prov.currentColour ?? '—'} ({prov.colourChangesCount} change(s))
                  </p>
                  <p className="mt-1 text-slate-600">
                    Imported: {prov.isImported ? `Yes (${prov.importedDate ?? 'date unknown'})` : 'No'}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Taxi History + Combined Manufacturer Recalls */}
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-3xl border border-slate-200 bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Taxi &amp; private hire history
                </h2>
                <SourceBadge kind="supplier" label="CarGuide Taxi Check" />
              </div>
              <div className="mt-3">
                {renderStatusPill(enh?.streamStatuses.taxi_history, 'No taxi / PHV history recorded')}
              </div>
              {enh?.taxiHistory ? (
                enh.taxiHistory.isPossibleTaxi ? (
                  <div className="mt-3 space-y-2 text-xs text-rose-900">
                    <p className="font-semibold">
                      {enh.taxiHistory.reason || 'Vehicle matches UK taxi or private hire licensing records.'}
                    </p>
                    {enh.taxiHistory.records.map((r) => (
                      <div key={String(r.recordId)} className="rounded-xl border border-rose-200 bg-rose-50 p-3">
                        <p className="font-bold">{r.authority ?? 'Licensing authority'}</p>
                        <p>
                          Licence: {r.licenceStartDate ?? '—'} to {r.licenceExpiryDate ?? '—'}
                          {r.wheelchairAdapted ? ' · Wheelchair adapted' : ''}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3 text-xs leading-relaxed text-slate-600">
                    No UK council taxi or private hire licensing records were matched for this
                    registration.
                  </p>
                )
              ) : (
                <p className="mt-3 text-xs text-amber-800">
                  Taxi and private hire data could not be verified for this report.
                </p>
              )}
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Manufacturer safety recalls
                </h2>
                <SourceBadge kind="supplier" label="Combined DVSA + SMMT" />
              </div>
              <div className="mt-3">
                {renderStatusPill(enh?.streamStatuses.combined_recalls, 'No open recalls recorded')}
              </div>
              {enh?.recalls ? (
                enh.recalls.recallCount > 0 ? (
                  <div className="mt-3 space-y-2.5">
                    {enh.recalls.recalls.map((rec, i) => (
                      <div
                        key={i}
                        className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-950"
                      >
                        <FileWarning className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                        <span>{rec.description}</span>
                      </div>
                    ))}
                    {enh.recalls.manufacturerRecallUrl && (
                      <a
                        href={enh.recalls.manufacturerRecallUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-bold text-[#0057FF] hover:underline"
                      >
                        Verify directly on manufacturer recall portal <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                ) : (
                  <p className="mt-3 text-xs leading-relaxed text-slate-600">
                    No outstanding manufacturer safety recalls were returned across the combined DVSA
                    and SMMT databases.
                  </p>
                )
              ) : (
                <p className="mt-3 text-xs text-amber-800">
                  Manufacturer recall data is currently unavailable — verify directly with a main
                  dealer using the VIN.
                </p>
              )}
            </div>
          </div>

          {/* SalvageGuide Records & Photos */}
          <div className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-extrabold text-slate-950">
                UK salvage auction history &amp; photographs
              </h2>
              <SourceBadge kind="supplier" label="SalvageGuide" />
            </div>
            <div className="mt-3">
              {renderStatusPill(salvage?.checkStatus, 'No salvage auction records found')}
            </div>
            {salvage?.salvageFound && salvage.records.length > 0 ? (
              <div className="mt-4 space-y-4">
                {salvage.records.map((rec) => (
                  <div key={String(rec.recordId)} className="rounded-2xl border border-rose-200 bg-rose-50/60 p-4">
                    <p className="text-sm font-extrabold text-rose-950">
                      {rec.lotDesc || `Salvage Lot #${rec.recordId}`}
                    </p>
                    <p className="mt-1 text-xs text-rose-800">
                      {[
                        rec.lotDate,
                        rec.location,
                        rec.mileage ? `${rec.mileage.toLocaleString()} mi` : null,
                        rec.primaryDamage ? `Primary: ${rec.primaryDamage}` : null,
                        rec.secondaryDamage ? `Secondary: ${rec.secondaryDamage}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {rec.externalImageUrls.length > 0 && (
                      <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                        {rec.externalImageUrls.map((url, idx) => (
                          <a
                            key={idx}
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            className="h-24 w-36 shrink-0 overflow-hidden rounded-xl border border-rose-200 bg-white"
                          >
                            <img src={url} alt={`Salvage lot ${rec.recordId}`} className="h-full w-full object-cover" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-600">
                {salvage?.checkStatus === 'verified_clear'
                  ? 'No UK salvage auction lots or auction damage photographs were found on SalvageGuide.'
                  : 'SalvageGuide check was not confirmed — do not assume no auction history exists.'}
              </p>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 3. MILEAGE & SERVICE HISTORY                                      */}
      {/* ================================================================= */}
      {activeSection === 'mileage_service' && (
        <div className="space-y-6">
          <div className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xl font-extrabold text-slate-950">
                  Unified mileage &amp; servicing timeline
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Cross-references DVSA MOT tests, Experian independent mileage readings, historical
                  advert mileages, and manufacturer service stamps.
                </p>
              </div>
              <SourceBadge kind="supplier" label="DVSA · Experian NMR · OEM · Cazana" />
            </div>
            <div className="mt-5">
              <UnifiedMileageServiceChart
                motTests={motTests}
                independentMileage={enh?.independentMileage ?? []}
                historicalAdverts={enh?.historicalAdverts ?? []}
                serviceEvents={enh?.serviceHistory?.events ?? []}
              />
            </div>
          </div>

          {/* Manufacturer Digital Service History (Async-Aware!) */}
          <div className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Manufacturer digital service history
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Retrieved directly from participating OEM digital service portals.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <SourceBadge kind="supplier" label="OEM Digital Service Portal" />
                {enh?.serviceHistory?.status === 'pending' && onPollServiceHistory && !isDemo && (
                  <button
                    type="button"
                    disabled={pollingServiceHistory}
                    onClick={onPollServiceHistory}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-[#0057FF] px-3 text-xs font-bold text-white hover:bg-[#0046D5] disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${pollingServiceHistory ? 'animate-spin' : ''}`} />
                    <span>Check OEM update</span>
                  </button>
                )}
              </div>
            </div>

            {enh?.serviceHistory?.status === 'pending' ? (
              <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3.5 text-xs text-sky-950">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
                <div>
                  <strong>Awaiting manufacturer portal response:</strong>{' '}
                  {enh.serviceHistory.note ||
                    'OEM digital service history is fetched asynchronously. Refresh shortly — you will not be charged again.'}
                </div>
              </div>
            ) : enh?.serviceHistory?.events && enh.serviceHistory.events.length > 0 ? (
              <div className="mt-4 space-y-3">
                {enh.serviceHistory.events.map((ev, idx) => (
                  <div
                    key={`${ev.date}-${idx}`}
                    className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-display text-sm font-extrabold text-slate-950">
                        {ev.serviceType || 'Scheduled Manufacturer Service'}
                      </p>
                      <span className="font-mono text-xs font-bold text-[#0057FF]">
                        {ev.date}
                        {typeof ev.mileage === 'number'
                          ? ` · ${ev.mileage.toLocaleString()} ${ev.mileageUnit}`
                          : ''}
                      </span>
                    </div>
                    {ev.provider && (
                      <p className="mt-1 text-xs font-medium text-slate-600">{ev.provider}</p>
                    )}
                    {ev.actions.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {ev.actions.map((a, aIdx) => (
                          <span
                            key={aIdx}
                            className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200"
                          >
                            {a}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                {enh?.serviceHistory?.note ||
                  'No digital manufacturer service records were returned. Independent garage servicing or paper service books will not appear in OEM portals — ask the seller for stamped invoices.'}
              </p>
            )}
          </div>

          {/* Independent Mileage Registry + DVSA MOT Accordion */}
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="rounded-3xl border border-slate-200 bg-white p-6 lg:col-span-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Independent mileage log
                </h2>
                <SourceBadge kind="supplier" label="Experian NMR" />
              </div>
              {enh?.independentMileage && enh.independentMileage.length > 0 ? (
                <div className="mt-4 divide-y divide-slate-100 text-xs">
                  {[...enh.independentMileage].reverse().map((m, i) => (
                    <div key={i} className="flex items-center justify-between py-2.5">
                      <div>
                        <p className="font-bold text-slate-900">{m.date}</p>
                        <p className="text-slate-500">{m.source}</p>
                      </div>
                      <span className="font-mono text-sm font-extrabold text-slate-900">
                        {m.mileage.toLocaleString()} mi
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-4 text-xs text-slate-500">
                  No independent mileage registry readings available for this vehicle.
                </p>
              )}
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-6 lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  DVSA MOT history ({motTests.length})
                </h2>
                <SourceBadge kind="supplier" label="DVSA Official MOT" />
              </div>
              <div className="mt-4 divide-y divide-slate-100 rounded-2xl border border-slate-200">
                {motTests.slice(0, 10).map((test, idx) => {
                  const open = expandedMotIdx === idx;
                  const passed = test.testResult.toUpperCase() === 'PASSED';
                  return (
                    <div key={`${test.completedDate}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => setExpandedMotIdx(open ? null : idx)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-3 text-left text-xs hover:bg-slate-50"
                      >
                        <div className="flex items-center gap-3">
                          <span className={`font-mono font-extrabold ${passed ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {passed ? 'PASS' : 'FAIL'}
                          </span>
                          <span className="font-semibold text-slate-900">
                            {test.completedDate.slice(0, 10)}
                          </span>
                          {typeof test.odometerValue === 'number' && (
                            <span className="font-mono text-slate-500">
                              {test.odometerValue.toLocaleString()} {test.odometerUnit ?? 'MI'}
                            </span>
                          )}
                        </div>
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          {test.defects.length} notes
                          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        </span>
                      </button>
                      {open && test.defects.length > 0 && (
                        <ul className="space-y-1 border-t border-slate-100 bg-[#F9FBFF] px-4 py-3 text-xs text-slate-700">
                          {test.defects.map((d, di) => (
                            <li key={di}>
                              <strong className="text-slate-900">[{d.type}]</strong> {d.text}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 4. HISTORICAL ADVERTS & DEEP WEB OSINT                            */}
      {/* ================================================================= */}
      {activeSection === 'adverts' && (
        <div className="space-y-6">
          <div className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xl font-extrabold text-slate-950">
                  Historical UK advert archive &amp; price timeline
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Compare previous advertised prices, mileages, sellers, descriptions, and
                  photographs to spot condition or specification changes.
                </p>
              </div>
              <SourceBadge kind="supplier" label="Cazana / Percayso Archive" />
            </div>

            {enh?.historicalAdverts && enh.historicalAdverts.length > 0 ? (
              <div className="mt-5 space-y-6">
                <HistoricalPriceChart adverts={enh.historicalAdverts} />

                <div className="space-y-4">
                  {enh.historicalAdverts.map((ad, idx) => (
                    <div
                      key={idx}
                      className="grid gap-4 rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4 sm:grid-cols-12"
                    >
                      {ad.imageUrls[0] && (
                        <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100 sm:col-span-4">
                          <img
                            src={ad.imageUrls[0]}
                            alt={`Historical advert ${ad.lastSeenDate ?? ''}`}
                            className="aspect-[16/10] h-full w-full object-cover"
                          />
                        </div>
                      )}
                      <div className={ad.imageUrls[0] ? 'sm:col-span-8' : 'sm:col-span-12'}>
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="font-display text-lg font-extrabold text-slate-950">
                            {typeof ad.priceGbp === 'number'
                              ? `£${ad.priceGbp.toLocaleString()}`
                              : 'Price not listed'}
                          </p>
                          <span className="font-mono text-xs font-semibold text-slate-500">
                            {ad.firstSeenDate ?? '—'} → {ad.lastSeenDate ?? '—'}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-semibold text-slate-700">
                          {[
                            ad.sellerName,
                            ad.dealerType,
                            typeof ad.mileage === 'number' ? `${ad.mileage.toLocaleString()} miles` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {ad.advertText && (
                          <p className="mt-2 text-xs leading-relaxed text-slate-600">{ad.advertText}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="mt-4 text-xs text-slate-500">
                No historical advert records were returned by Cazana/Percayso for this registration.
              </p>
            )}
          </div>

          {/* Existing Car AI Deep Web Intelligence & Plate-OCR Photos */}
          <div className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Car AI Deep Web &amp; Plate-OCR Sightings
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Indexed forums, enthusiast auctions, classifieds, and registration-matched web
                  photographs.
                </p>
              </div>
              <SourceBadge kind="web" label="Public Web + Gemini Vision OCR" />
            </div>

            {osint && (osint.adverts.length > 0 || osint.sightings.length > 0) ? (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {osint.adverts.map((a) => (
                  <a
                    key={a.id}
                    href={a.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4 transition-colors hover:border-[#0057FF]/40"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                      <span className="text-[#0057FF]">{a.platform}</span>
                      <span className="rounded-full bg-white px-2 py-0.5 text-slate-700 ring-1 ring-slate-200">
                        {a.status}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs font-extrabold text-slate-950">{a.title}</p>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-600">{a.snippet}</p>
                  </a>
                ))}
                {osint.sightings.map((s) => (
                  <a
                    key={s.id}
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4 transition-colors hover:border-[#0057FF]/40"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                      <span className="text-slate-700">{s.sourceDomain}</span>
                      <span className="rounded-full bg-white px-2 py-0.5 text-slate-600 ring-1 ring-slate-200">
                        {s.category}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs font-extrabold text-slate-950">{s.title}</p>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-600">{s.snippet}</p>
                  </a>
                ))}
              </div>
            ) : (
              <p className="mt-4 text-xs text-slate-500">
                No indexed public web mentions or forum threads were matched for this registration.
              </p>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 5. VALUATION & MARKET INTELLIGENCE                                */}
      {/* ================================================================= */}
      {activeSection === 'valuation' && (
        <div className="space-y-6">
          <div className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xl font-extrabold text-slate-950">
                  Current market value &amp; 3-year depreciation forecast
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {enh?.bregoValuations?.vehicleDesc ||
                    item.provenanceData?.valuation?.vehicleDesc ||
                    'Derivative-matched UK market benchmark'}
                </p>
              </div>
              <SourceBadge kind="supplier" label="Brego Current & Future Valuations" />
            </div>

            <div className="mt-5 grid gap-4 sm:grid-cols-3">
              <div className="rounded-2xl border-2 border-[#0057FF]/30 bg-[#EEF4FF]/50 p-4">
                <p className="text-xs font-bold uppercase text-[#0057FF]">Dealer Retail Average</p>
                <p className="mt-1 font-display text-3xl font-extrabold text-slate-950">
                  {retailAvg ? `£${retailAvg.toLocaleString()}` : 'Unavailable'}
                </p>
                {retailLow && retailHigh && (
                  <p className="mt-1 text-xs text-slate-600">
                    Low £{retailLow.toLocaleString()} · High £{retailHigh.toLocaleString()}
                  </p>
                )}
              </div>
              <div className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                <p className="text-xs font-bold uppercase text-slate-500">Estimated Private Sale</p>
                <p className="mt-1 font-display text-3xl font-extrabold text-slate-950">
                  {privateEstimate ? `£${privateEstimate.toLocaleString()}` : 'Unavailable'}
                </p>
                <p className="mt-1 text-xs text-slate-500">Midpoint guide between trade &amp; retail</p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                <p className="text-xs font-bold uppercase text-slate-500">Trade / Part-Exchange</p>
                <p className="mt-1 font-display text-3xl font-extrabold text-slate-950">
                  {tradeAvg ? `£${tradeAvg.toLocaleString()}` : 'Unavailable'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {enh?.bregoValuations?.current?.tradeLow
                    ? `Trade low £${enh.bregoValuations.current.tradeLow.toLocaleString()}`
                    : 'Wholesale benchmark'}
                </p>
              </div>
            </div>

            {enh?.bregoValuations && enh.bregoValuations.forecastPoints.length >= 2 && (
              <div className="mt-6 border-t border-slate-100 pt-6">
                <h3 className="mb-3 flex items-center gap-2 font-display text-base font-extrabold text-slate-950">
                  <TrendingDown className="h-4 w-4 text-[#0057FF]" />
                  Future depreciation projection ({enh.bregoValuations.milesPerAnnum.toLocaleString()} mi/yr)
                </h3>
                <DepreciationForecastChart points={enh.bregoValuations.forecastPoints} />
              </div>
            )}

            {/* Interactive Asking Price Assessment */}
            <div className="mt-6 rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                    Is the seller&apos;s asking price fair?
                  </p>
                  <p className="text-xs text-slate-500">
                    Enter the advertised price to compare instantly against Brego retail value.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-500">£</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={askingPriceInput}
                    onChange={(e) => setAskingPriceInput(e.target.value)}
                    placeholder={retailAvg ? String(retailAvg) : 'e.g. 34950'}
                    className="h-9 w-32 rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs font-bold text-slate-900 focus:border-[#0057FF] focus:outline-none"
                  />
                </div>
              </div>
              {askingDelta !== null && (
                <p
                  className={`mt-3 text-xs font-bold ${
                    askingDelta <= 0 ? 'text-emerald-700' : askingDelta <= 1000 ? 'text-amber-800' : 'text-rose-700'
                  }`}
                >
                  {askingDelta <= 0
                    ? `£${Math.abs(askingDelta).toLocaleString()} below Brego retail average — competitively priced provided condition and service records check out.`
                    : `£${askingDelta.toLocaleString()} above Brego retail average — consider negotiating using comparable listings and upcoming maintenance costs.`}
                </p>
              )}
              {guide?.asking_price_assessment && (
                <p className="mt-2 text-xs leading-relaxed text-slate-600">
                  <strong className="text-slate-800">AI value note:</strong>{' '}
                  {guide.asking_price_assessment}
                </p>
              )}
            </div>
          </div>

          {/* Market Demand & Desirability */}
          {enh?.desirability && enh.desirability.length > 0 && (
            <div className="rounded-3xl border border-slate-200 bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-lg font-extrabold text-slate-950">
                  Market demand &amp; desirability
                </h2>
                <SourceBadge kind="supplier" label="Brego Market Demand" />
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                {enh.desirability.slice(0, 2).map((d) => (
                  <div key={d.region} className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                    <div className="flex items-center justify-between">
                      <span className="font-display text-sm font-extrabold text-slate-950">
                        {d.region}
                      </span>
                      <span className="rounded-full bg-[#EEF4FF] px-3 py-1 text-xs font-extrabold text-[#0057FF]">
                        Desirability {d.desirabilityRating ?? '—'}/100
                      </span>
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <p className="text-slate-400">Avg days listed</p>
                        <p className="font-bold text-slate-900">{d.averageAdvertDays ?? '—'} days</p>
                      </div>
                      <div>
                        <p className="text-slate-400">Active adverts</p>
                        <p className="font-bold text-slate-900">{d.advertQty ?? '—'}</p>
                      </div>
                      <div>
                        <p className="text-slate-400">Price range</p>
                        <p className="font-bold text-slate-900">
                          {d.minAdvertPrice && d.maxAdvertPrice
                            ? `£${Math.round(d.minAdvertPrice / 1000)}k–£${Math.round(d.maxAdvertPrice / 1000)}k`
                            : '—'}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Comparable Advertised Vehicles */}
          <div className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-extrabold text-slate-950">
                Comparable vehicles currently advertised
              </h2>
              <SourceBadge kind="supplier" label="MarketCheck UK" />
            </div>

            {enh?.comparables && enh.comparables.length > 0 ? (
              <div className="mt-4 space-y-4">
                <ComparablePricingStrip
                  comparables={enh.comparables}
                  subjectRetailAvg={retailAvg}
                />
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[600px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-3">Comparable vehicle</th>
                        <th className="py-2 px-3">Price</th>
                        <th className="py-2 px-3">Mileage</th>
                        <th className="py-2 px-3">Days listed</th>
                        <th className="py-2 pl-3">Location / Seller</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {enh.comparables.map((c) => (
                        <tr key={c.advertId}>
                          <td className="py-2.5 pr-3 font-bold text-slate-900">
                            {c.url ? (
                              <a href={c.url} target="_blank" rel="noreferrer" className="text-[#0057FF] hover:underline">
                                {c.heading}
                              </a>
                            ) : (
                              c.heading
                            )}
                            {c.colour && <span className="ml-1.5 font-normal text-slate-500">({c.colour})</span>}
                          </td>
                          <td className="py-2.5 px-3 font-display font-extrabold text-slate-950">
                            {c.priceGbp ? `£${c.priceGbp.toLocaleString()}` : '—'}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-700">
                            {c.mileage ? `${c.mileage.toLocaleString()} mi` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600">
                            {typeof c.daysOnMarket === 'number' ? `${c.daysOnMarket}d` : '—'}
                          </td>
                          <td className="py-2.5 pl-3 text-slate-600">
                            {[c.city, c.sellerType].filter(Boolean).join(' · ') || c.sellerName || 'UK'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="mt-4 text-xs text-slate-500">
                No live comparable vehicles were returned for this derivative and search radius.
              </p>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 6. SPECIFICATION & STANDARD EQUIPMENT                             */}
      {/* ================================================================= */}
      {activeSection === 'specification' && (
        <div className="space-y-6">
          <div className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl font-extrabold text-slate-950">
                Technical specification &amp; performance
              </h2>
              <SourceBadge kind="supplier" label="Solifi Technical Data" />
            </div>

            {enh?.technicalSpec ? (
              <div className="mt-5 grid gap-5 md:grid-cols-3 text-xs">
                <div className="space-y-2 rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                  <p className="flex items-center gap-1.5 font-bold uppercase text-[#0057FF]">
                    <Cpu className="h-3.5 w-3.5" /> Engine &amp; Performance
                  </p>
                  <p>Power: <strong>{enh.technicalSpec.powerBhp ?? '—'} bhp ({enh.technicalSpec.powerPs ?? '—'} ps)</strong></p>
                  <p>Torque: <strong>{enh.technicalSpec.torqueNm ?? '—'} Nm</strong></p>
                  <p>0–60 mph: <strong>{enh.technicalSpec.zeroTo60Mph ? `${enh.technicalSpec.zeroTo60Mph} s` : '—'}</strong></p>
                  <p>Top speed: <strong>{enh.technicalSpec.topSpeedMph ? `${enh.technicalSpec.topSpeedMph} mph` : '—'}</strong></p>
                  <p>Engine: <strong>{enh.technicalSpec.engineCapacityCc ? `${enh.technicalSpec.engineCapacityCc.toLocaleString()} cc` : '—'} {enh.technicalSpec.cylinders ? `(${enh.technicalSpec.cylinders}-cyl)` : ''}</strong></p>
                  <p>Drivetrain: <strong>{enh.technicalSpec.drivetrain ?? '—'} · {enh.technicalSpec.transmission ?? '—'}</strong></p>
                </div>

                <div className="space-y-2 rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                  <p className="flex items-center gap-1.5 font-bold uppercase text-[#0057FF]">
                    <Gauge className="h-3.5 w-3.5" /> Economy, Emissions &amp; Insurance
                  </p>
                  <p>Insurance group (1–50): <strong>{enh.technicalSpec.insuranceGroup1To50 ?? '—'}</strong></p>
                  <p>WLTP combined: <strong>{enh.technicalSpec.wltpCombinedMpg ? `${enh.technicalSpec.wltpCombinedMpg} mpg` : '—'}</strong></p>
                  <p>NEDC combined: <strong>{enh.technicalSpec.nedcCombinedMpg ? `${enh.technicalSpec.nedcCombinedMpg} mpg` : '—'}</strong></p>
                  <p>CO₂ emissions: <strong>{enh.technicalSpec.co2Gkm ? `${enh.technicalSpec.co2Gkm} g/km` : '—'}</strong></p>
                  <p>Emission class: <strong>{enh.technicalSpec.emissionClass ?? '—'}</strong></p>
                  <p>Fuel tank: <strong>{enh.technicalSpec.fuelCapacityLitres ? `${enh.technicalSpec.fuelCapacityLitres} L` : '—'}</strong></p>
                  {enh.technicalSpec.evBatteryKwh && (
                    <p>EV battery / range: <strong>{enh.technicalSpec.evBatteryKwh} kWh · {enh.technicalSpec.evRangeMiles ?? '—'} mi</strong></p>
                  )}
                </div>

                <div className="space-y-2 rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                  <p className="flex items-center gap-1.5 font-bold uppercase text-[#0057FF]">
                    <Car className="h-3.5 w-3.5" /> Dimensions &amp; Capacities
                  </p>
                  <p>Length × Width: <strong>{enh.technicalSpec.lengthMm ?? '—'} × {enh.technicalSpec.widthMm ?? '—'} mm</strong></p>
                  <p>Height / Wheelbase: <strong>{enh.technicalSpec.heightMm ?? '—'} / {enh.technicalSpec.wheelbaseMm ?? '—'} mm</strong></p>
                  <p>Boot space: <strong>{enh.technicalSpec.bootspaceLitres ? `${enh.technicalSpec.bootspaceLitres} L` : '—'}</strong></p>
                  <p>Kerb / Gross weight: <strong>{enh.technicalSpec.kerbWeightKg ?? '—'} / {enh.technicalSpec.grossWeightKg ?? '—'} kg</strong></p>
                  <p>Doors / Seats: <strong>{enh.technicalSpec.doors ?? '—'} doors · {enh.technicalSpec.seats ?? '—'} seats</strong></p>
                  <p>Max braked towing: <strong>{enh.technicalSpec.maxBrakedTowingKg ? `${enh.technicalSpec.maxBrakedTowingKg} kg` : 'Not rated'}</strong></p>
                </div>
              </div>
            ) : (
              <p className="mt-4 text-xs text-slate-500">
                Detailed derivative technical specification is unavailable for this registration.
              </p>
            )}
          </div>

          {/* Standard Model Equipment with explicit build-sheet disclaimer */}
          <div className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-extrabold text-slate-950">
                Standard model equipment
              </h2>
              <SourceBadge kind="supplier" label="Solifi Standard Specification" />
            </div>

            <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>
                <strong>Standard derivative specification:</strong> Lists equipment fitted as
                standard to this UK model derivative when new. It is <strong>not</strong> a
                VIN-decoded factory build sheet — always verify optional extras and retrofits on
                the physical vehicle.
              </span>
            </div>

            {equipmentByCategory.length > 0 ? (
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                {equipmentByCategory.map(([cat, items]) => (
                  <div key={cat} className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                    <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-700">
                      <Sliders className="h-3.5 w-3.5 text-[#0057FF]" /> {cat}
                    </p>
                    <ul className="mt-2.5 space-y-1.5 text-xs text-slate-700">
                      {items.map((desc, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          <span>{desc}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-4 text-xs text-slate-500">
                Standard equipment specification was not returned for this derivative.
              </p>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 7. OWNERSHIP & MAINTENANCE COSTS                                  */}
      {/* ================================================================= */}
      {activeSection === 'ownership' && (
        <div className="space-y-6">
          <div className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl font-extrabold text-slate-950">
                Ownership, tax, fuel &amp; maintenance forecast
              </h2>
              <SourceBadge kind="supplier" label="Solifi SMR & Fuel · AutoPredict · UK VED" />
            </div>

            <div className="mt-5">
              <AnnualOwnershipCostChart
                annualFuelGbp={annualFuelGbp}
                annualSmrGbp={annualSmrGbp}
                annualTaxGbp={annualTaxGbp}
                annualDepreciationGbp={annualDepreciationGbp}
              />
            </div>

            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 text-xs">
              <div className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                <p className="font-bold uppercase text-slate-400">Annual UK Road Tax</p>
                <p className="mt-1 font-display text-2xl font-extrabold text-slate-950">
                  {annualTaxGbp ? `£${Math.round(annualTaxGbp)}/yr` : 'Unavailable'}
                </p>
                <p className="mt-1 text-slate-500">
                  {enh?.annualRoadTax?.isPremiumSupplementApplicable
                    ? 'Includes £40k+ expensive car supplement'
                    : 'Standard annual VED rate'}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                <p className="font-bold uppercase text-slate-400">Fuel Cost Per Mile</p>
                <p className="mt-1 font-display text-2xl font-extrabold text-slate-950">
                  {enh?.isElectricVehicle
                    ? 'BEV (N/A)'
                    : enh?.fuelCost?.pencePerMile
                      ? `${enh.fuelCost.pencePerMile}p/mi`
                      : 'Unavailable'}
                </p>
                <p className="mt-1 text-slate-500">
                  {enh?.isElectricVehicle
                    ? 'ICE fuel cost skipped for pure EV'
                    : enh?.fuelCost?.annualFuelCostGbp
                      ? `~£${Math.round(enh.fuelCost.annualFuelCostGbp).toLocaleString()}/yr (${enh.fuelCost.milesPerAnnum.toLocaleString()} mi)`
                      : 'Solifi fuel cost forecast'}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                <p className="font-bold uppercase text-slate-400">3-Year SMR Budget</p>
                <p className="mt-1 font-display text-2xl font-extrabold text-slate-950">
                  {enh?.smrBudget?.totalBudgetGbp
                    ? `£${Math.round(enh.smrBudget.totalBudgetGbp).toLocaleString()}`
                    : 'Unavailable'}
                </p>
                <p className="mt-1 text-slate-500">
                  {enh?.smrBudget?.pencePerMile
                    ? `${enh.smrBudget.pencePerMile}p/mi servicing, repairs & tyres`
                    : 'Solifi SMR expenditure'}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                <p className="font-bold uppercase text-slate-400">Predicted Lifespan</p>
                <p className="mt-1 font-display text-2xl font-extrabold text-slate-950">
                  {enh?.predictedLifespan?.yearsLeftPrediction
                    ? `${enh.predictedLifespan.yearsLeftPrediction} yrs left`
                    : 'Unavailable'}
                </p>
                <p className="mt-1 text-slate-500">
                  {enh?.predictedLifespan?.oneYearSurvivalPct
                    ? `${enh.predictedLifespan.oneYearSurvivalPct}% 1-year road probability`
                    : 'AutoPredict longevity model'}
                </p>
              </div>
            </div>
          </div>

          {/* SMR Breakdown + Solifi Service Intervals */}
          <div className="grid gap-6 lg:grid-cols-2">
            {enh?.smrBudget && (
              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <h3 className="flex items-center gap-2 font-display text-lg font-extrabold text-slate-950">
                  <PoundSterling className="h-4 w-4 text-[#0057FF]" />
                  SMR expenditure breakdown ({enh.smrBudget.termMonths} months)
                </h3>
                <div className="mt-4 space-y-2 text-xs">
                  {[
                    ['Scheduled Servicing', enh.smrBudget.servicingGbp],
                    ['Mechanical Repairs', enh.smrBudget.repairsGbp],
                    ['Replacement Tyres', enh.smrBudget.tyresGbp],
                    ['Annual MOT Tests', enh.smrBudget.motGbp],
                    ['Inspections & Fluids', enh.smrBudget.inspectionGbp],
                  ].map(([label, val]) => (
                    <div
                      key={label as string}
                      className="flex items-center justify-between rounded-xl border border-slate-100 bg-[#F9FBFF] px-3.5 py-2.5"
                    >
                      <span className="font-semibold text-slate-700">{label as string}</span>
                      <span className="font-display font-extrabold text-slate-950">
                        {typeof val === 'number' ? `£${Math.round(val).toLocaleString()}` : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {enh?.serviceSchedule && (
              <div className="rounded-3xl border border-slate-200 bg-white p-6">
                <h3 className="flex items-center gap-2 font-display text-lg font-extrabold text-slate-950">
                  <Wrench className="h-4 w-4 text-[#0057FF]" />
                  Manufacturer service intervals &amp; capacities
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {enh.serviceSchedule.isVariableServicing
                    ? 'Condition-based / variable servicing regime.'
                    : 'Fixed time & mileage servicing regime.'}{' '}
                  {enh.serviceSchedule.oilCapacityLitres
                    ? `Oil: ${enh.serviceSchedule.oilCapacityLitres} L`
                    : ''}{' '}
                  {enh.serviceSchedule.coolantCapacityLitres
                    ? `· Coolant: ${enh.serviceSchedule.coolantCapacityLitres} L`
                    : ''}
                </p>
                <div className="mt-4 space-y-2 text-xs">
                  {enh.serviceSchedule.intervals.map((iv, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between rounded-xl border border-slate-100 bg-[#F9FBFF] px-3.5 py-2.5"
                    >
                      <span className="font-bold text-slate-900">{iv.name}</span>
                      <span className="font-mono text-slate-600">
                        {[
                          iv.intervalMiles ? `${iv.intervalMiles.toLocaleString()} mi` : null,
                          iv.intervalMonths ? `${iv.intervalMonths} months` : null,
                        ]
                          .filter(Boolean)
                          .join(' / ')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 8. AI BUYING ADVICE & VIEWING CO-PILOT                            */}
      {/* ================================================================= */}
      {activeSection === 'ai_advice' && (
        <div className="space-y-6">
          <div className="rounded-3xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xl font-extrabold text-slate-950">
                  Car AI vehicle-specific buying advice
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Synthesised from DVLA, MOT, Experian, SalvageGuide, recalls, service history,
                  valuation, and maintenance forecasts. Advisory only — never alters official records.
                </p>
              </div>
              <SourceBadge kind="ai" label="AI Analysis & Estimates" />
            </div>

            {guide ? (
              <div className="mt-5 space-y-6">
                <div className="rounded-2xl border border-[#0057FF]/20 bg-[#EEF4FF]/50 p-4 text-sm text-slate-900">
                  <p className="font-display font-extrabold text-slate-950">{guide.verdict_headline}</p>
                  <p className="mt-2 text-xs leading-relaxed text-slate-700">
                    {guide.mileage_and_service_status}
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                    {guide.mot_pattern_analysis}
                  </p>
                </div>

                {/* Known mechanical weaknesses */}
                {guide.known_model_faults.length > 0 && (
                  <div>
                    <h3 className="font-display text-base font-extrabold text-slate-950">
                      Known mechanical weaknesses &amp; estimated UK repair costs
                    </h3>
                    <div className="mt-3 grid gap-3 md:grid-cols-2">
                      {guide.known_model_faults.map((f, i) => (
                        <div key={i} className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-950">{f.component}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                                f.severity === 'High'
                                  ? 'bg-rose-100 text-rose-800'
                                  : f.severity === 'Medium'
                                    ? 'bg-amber-100 text-amber-900'
                                    : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {f.severity} · {f.est_uk_repair_cost_gbp}
                            </span>
                          </div>
                          <p className="mt-1.5 leading-relaxed text-slate-600">{f.symptom_to_check}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Physical inspection checklist */}
                <div>
                  <h3 className="font-display text-base font-extrabold text-slate-950">
                    Vehicle-specific physical inspection checklist
                  </h3>
                  <div className="mt-3 grid gap-4 md:grid-cols-2 text-xs">
                    {(
                      [
                        ['Cold start & engine', guide.physical_inspection_checklist.cold_start_and_engine],
                        ['Test drive & gearbox', guide.physical_inspection_checklist.test_drive_and_gearbox],
                        ['Bodywork & underside', guide.physical_inspection_checklist.bodywork_and_underside],
                        ['Paperwork & electronics', guide.physical_inspection_checklist.paperwork_and_electronics],
                      ] as Array<[string, string[]]>
                    ).map(([title, list]) => (
                      <div key={title} className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                        <p className="font-bold uppercase text-[#0057FF]">{title}</p>
                        <ul className="mt-2 space-y-1.5 text-slate-700">
                          {list.map((pt, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                              <span>{pt}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Seller questions + Recommended actions + Negotiation */}
                <div className="grid gap-4 md:grid-cols-2 text-xs">
                  <div className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                    <p className="flex items-center gap-1.5 font-bold uppercase text-slate-700">
                      <History className="h-3.5 w-3.5 text-[#0057FF]" /> Questions to ask the seller
                    </p>
                    <ul className="mt-2.5 space-y-1.5 text-slate-700">
                      {(guide.seller_questions ?? guide.negotiation_leverage).map((q, i) => (
                        <li key={i}>• {q}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
                    <p className="flex items-center gap-1.5 font-bold uppercase text-slate-700">
                      <Sparkles className="h-3.5 w-3.5 text-[#0057FF]" /> Recommended actions &amp; negotiation
                    </p>
                    <ul className="mt-2.5 space-y-1.5 text-slate-700">
                      {(guide.recommended_actions ?? guide.negotiation_leverage).map((a, i) => (
                        <li key={i}>• {a}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            ) : (
              <p className="mt-4 text-xs text-slate-500">
                Full AI buying advice will appear here once generated for this report.
              </p>
            )}
          </div>

          {/* Preserve existing Viewing Co-Pilot */}
          <Suspense fallback={null}>
            <LazyViewingCopilotCard item={item} apiMode={apiMode} />
          </Suspense>
        </div>
      )}
    </div>
  );
};
