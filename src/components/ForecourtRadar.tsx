import { useMemo, useState, type FC } from 'react';
import {
  ArrowUpDown,
  ChevronRight,
  Download,
  Lock,
  Radar,
  ShieldAlert,
  ShieldCheck,
  Star,
} from 'lucide-react';
import type { ScanBatchItem } from '../types/plateIntel';
import { computeVehicleInsights } from '../lib/vehicleInsights';
import { exportTextDocument } from '../lib/mediaInput';
import type { TradeWatchlistItem } from '../lib/tradeWatchlist';
import { UkPlateBadge } from './UkPlateBadge';

type RadarSortKey = 'score' | 'risk' | 'margin' | 'mot';

interface RankedRadarRow {
  item: ScanBatchItem;
  title: string;
  latestMiles: number | null;
  motPassPct: number | null;
  criticalCount: number;
  warningCount: number;
  hasSalvage: boolean;
  hasProvenanceAlert: boolean;
  tradeVal: number | null;
  retailVal: number | null;
  estMargin: number | null;
  buyScore: number;
}

function scoreRadarItem(item: ScanBatchItem): RankedRadarRow {
  const dvla = item.vehicleData?.dvla ?? null;
  const dvsa = item.vehicleData?.dvsa ?? null;
  const flags = item.vehicleData?.redFlags ?? [];
  const insights = computeVehicleInsights(dvla, dvsa);
  const prov = item.provenanceData?.provenance ?? null;
  const val = item.provenanceData?.valuation ?? null;

  const criticalCount = flags.filter((f) => f.severity === 'critical').length;
  const warningCount = flags.filter((f) => f.severity === 'warning').length;
  const hasSalvage = Boolean(item.salvageData?.salvageFound && !item.salvageData.sandboxMode);
  const hasProvenanceAlert = Boolean(
    prov &&
      !item.provenanceData?.sandboxMode &&
      (prov.financeCount > 0 || prov.stolenCount > 0 || prov.writeOffCount > 0 || prov.isScrapped),
  );

  const latestMiles =
    dvsa?.motTests?.find((t) => typeof t.odometerValue === 'number')?.odometerValue ?? null;
  const tradeVal = val?.tradeValuation ?? null;
  const retailVal = val?.retailValuation ?? null;
  const estMargin =
    retailVal !== null && tradeVal !== null ? Math.max(0, retailVal - tradeVal) : null;

  // Compute transparent 0-100 Buy Score for fast auction/forecourt triaging
  let score = 88;
  score -= criticalCount * 18;
  score -= warningCount * 6;
  if (hasSalvage) score -= 28;
  if (hasProvenanceAlert) score -= 35;
  if (insights.motPassRatePct !== null) {
    if (insights.motPassRatePct >= 90) score += 8;
    else if (insights.motPassRatePct < 60) score -= 12;
  }
  if (estMargin !== null && estMargin >= 1800) score += 5;

  const title =
    [dvla?.yearOfManufacture, dvla?.make ?? dvsa?.make, dvsa?.model].filter(Boolean).join(' ') ||
    item.candidate.vehicleHint ||
    'Pending DVLA';

  return {
    item,
    title,
    latestMiles,
    motPassPct: insights.motPassRatePct,
    criticalCount,
    warningCount,
    hasSalvage,
    hasProvenanceAlert,
    tradeVal,
    retailVal,
    estMargin,
    buyScore: Math.max(5, Math.min(100, Math.round(score))),
  };
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? '' : String(val);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

interface ForecourtRadarProps {
  batchItems: ScanBatchItem[];
  watchlist: TradeWatchlistItem[];
  canAccessTradePro: boolean;
  onUnlockTradePro: () => void;
  onToggleWatchlist: (item: ScanBatchItem) => void;
  onOpenDossier: (itemId: string) => void;
}

export const ForecourtRadar: FC<ForecourtRadarProps> = ({
  batchItems,
  watchlist,
  canAccessTradePro,
  onUnlockTradePro,
  onToggleWatchlist,
  onOpenDossier,
}) => {
  const [sortBy, setSortBy] = useState<RadarSortKey>('score');

  const watchlistSet = useMemo(
    () => new Set(watchlist.map((w) => w.normalisedVrm)),
    [watchlist],
  );

  const ranked = useMemo(() => {
    const rows = batchItems.map(scoreRadarItem);
    return rows.sort((a, b) => {
      if (sortBy === 'risk') {
        const riskA = a.criticalCount * 10 + a.warningCount + (a.hasSalvage ? 15 : 0) + (a.hasProvenanceAlert ? 20 : 0);
        const riskB = b.criticalCount * 10 + b.warningCount + (b.hasSalvage ? 15 : 0) + (b.hasProvenanceAlert ? 20 : 0);
        return riskA - riskB || b.buyScore - a.buyScore;
      }
      if (sortBy === 'margin') {
        return (b.estMargin ?? -1) - (a.estMargin ?? -1) || b.buyScore - a.buyScore;
      }
      if (sortBy === 'mot') {
        return (b.motPassPct ?? -1) - (a.motPassPct ?? -1) || b.buyScore - a.buyScore;
      }
      return b.buyScore - a.buyScore;
    });
  }, [batchItems, sortBy]);

  if (batchItems.length < 2) return null;

  const handleExportCsv = async () => {
    const header = [
      'Rank',
      'VRM',
      'Vehicle',
      'Buy Score',
      'Latest Miles',
      'MOT Pass %',
      'Tax Status',
      'MOT Status',
      'Critical Flags',
      'Warnings',
      'Salvage Found',
      'Provenance Alert',
      'Trade Value GBP',
      'Retail Value GBP',
      'Est Margin GBP',
      'Watchlisted',
    ];

    const lines = [
      header.join(','),
      ...ranked.map((r, idx) =>
        [
          idx + 1,
          r.item.candidate.formatted,
          r.title,
          r.buyScore,
          r.latestMiles ?? '',
          r.motPassPct ?? '',
          r.item.vehicleData?.dvla?.taxStatus ?? '',
          r.item.vehicleData?.dvla?.motStatus ?? '',
          r.criticalCount,
          r.warningCount,
          r.hasSalvage ? 'YES' : 'No',
          r.hasProvenanceAlert ? 'YES' : 'No',
          r.tradeVal ?? '',
          r.retailVal ?? '',
          r.estMargin ?? '',
          watchlistSet.has(r.item.candidate.normalised) ? 'YES' : 'No',
        ]
          .map(escapeCsvCell)
          .join(','),
      ),
    ];

    await exportTextDocument({
      fileName: `car-ai-forecourt-radar-${new Date().toISOString().slice(0, 10)}.csv`,
      content: lines.join('\n'),
      mimeType: 'text/csv;charset=utf-8',
      title: 'Car AI Forecourt & Auction Radar CSV',
    });
  };

  return (
    <section className="cv-card rounded-3xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-600 text-white">
            <Radar className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm font-extrabold text-slate-900">
                Forecourt &amp; Auction Radar
              </h2>
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">
                Trade Pro
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              Side-by-side ranked shortlist across {batchItems.length} scanned vehicles
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => (canAccessTradePro ? void handleExportCsv() : onUnlockTradePro())}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
        >
          {canAccessTradePro ? (
            <Download className="h-3.5 w-3.5 text-blue-600" />
          ) : (
            <Lock className="h-3.5 w-3.5 text-amber-600" />
          )}
          <span>Export CSV Sheet</span>
        </button>
      </div>

      {!canAccessTradePro ? (
        <div className="space-y-3">
          <div
            aria-hidden="true"
            className="pointer-events-none select-none space-y-2 blur-[4px] opacity-75"
          >
            {ranked.slice(0, 3).map((row, idx) => (
              <div
                key={row.item.id}
                className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 p-3"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 font-mono text-xs font-extrabold text-emerald-800">
                    {row.buyScore}
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      #{idx + 1} · {row.item.candidate.formatted} · {row.title}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Buy Score ranked · Spread &amp; MOT pass rate compared
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-col items-stretch justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/80 p-3.5 sm:flex-row sm:items-center">
            <div className="text-xs text-slate-700">
              <strong className="text-slate-900">
                {batchItems.length} vehicles ranked by Buy Score &amp; margin.
              </strong>{' '}
              Upgrade to <strong>Trade Pro (£49.99/mo)</strong> for Forecourt Radar, CSV auction sheets
              &amp; Watchlist.
            </div>
            <button
              type="button"
              onClick={onUnlockTradePro}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white hover:bg-blue-700"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Unlock Trade Pro</span>
            </button>
          </div>
        </div>
      ) : (
      <>
      {/* Sort Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 mr-1">
          <ArrowUpDown className="h-3 w-3" />
          Rank by:
        </span>
        {(
          [
            ['score', 'Best Buy Score'],
            ['risk', 'Lowest Risk'],
            ['margin', 'Highest Margin (£)'],
            ['mot', 'MOT Pass %'],
          ] as Array<[RadarSortKey, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSortBy(key)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
              sortBy === key
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Ranked Shortlist */}
      <div className="space-y-2">
        {ranked.map((row, idx) => {
          const isSaved = watchlistSet.has(row.item.candidate.normalised);
          return (
            <div
              key={row.item.id}
              className="flex items-center justify-between gap-2.5 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3 transition-colors hover:border-blue-300 hover:bg-white"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div
                  className={`flex h-9 w-9 shrink-0 flex-col items-center justify-center rounded-xl font-mono text-xs font-extrabold ${
                    row.buyScore >= 75
                      ? 'bg-emerald-100 text-emerald-800'
                      : row.buyScore >= 50
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  <span>{row.buyScore}</span>
                  <span className="text-[8px] font-sans font-bold uppercase opacity-75">
                    #{idx + 1}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenDossier(row.item.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <UkPlateBadge vrm={row.item.candidate.formatted} size="sm" />
                    {row.hasSalvage || row.hasProvenanceAlert || row.criticalCount > 0 ? (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 ring-1 ring-rose-200">
                        <ShieldAlert className="h-3 w-3" />
                        {row.hasSalvage
                          ? 'Salvage'
                          : row.hasProvenanceAlert
                            ? 'Provenance Alert'
                            : `${row.criticalCount} Critical`}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                        <ShieldCheck className="h-3 w-3" />
                        Clean
                      </span>
                    )}
                    {row.estMargin !== null && (
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-bold text-blue-700 ring-1 ring-blue-200">
                        +£{row.estMargin.toLocaleString('en-GB')} spread
                      </span>
                    )}
                  </div>
                  <div className="mt-1 truncate text-xs font-bold text-slate-900">{row.title}</div>
                  <div className="text-[11px] text-slate-500">
                    {[
                      row.latestMiles !== null ? `${row.latestMiles.toLocaleString()} mi` : null,
                      row.motPassPct !== null ? `${row.motPassPct}% MOT pass` : null,
                      row.tradeVal !== null ? `Trade £${row.tradeVal.toLocaleString()}` : null,
                      row.retailVal !== null ? `Retail £${row.retailVal.toLocaleString()}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Fetching valuation & MOT metrics…'}
                  </div>
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => onToggleWatchlist(row.item)}
                  aria-label={isSaved ? 'Remove from Trade Watchlist' : 'Save to Trade Watchlist'}
                  className={`flex h-9 w-9 items-center justify-center rounded-xl border transition-colors ${
                    isSaved
                      ? 'border-amber-200 bg-amber-50 text-amber-600'
                      : 'border-slate-200 bg-white text-slate-400 hover:text-amber-500'
                  }`}
                >
                  <Star className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDossier(row.item.id)}
                  aria-label={`Open ${row.item.candidate.formatted}`}
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-blue-50 hover:text-blue-600"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      </>
      )}
    </section>
  );
};
