import { useMemo, useState, type FC } from 'react';
import type {
  BregoValuationPoint,
  ComparableAdvertItem,
  HistoricalAdvertItem,
  IndependentMileageObservation,
  ManufacturerServiceEvent,
  MotTestRecord,
} from '../types/plateIntel';

export interface UnifiedMileagePoint {
  date: string;
  ts: number;
  mileage: number;
  kind: 'mot' | 'independent' | 'advert' | 'service';
  label: string;
}

const KIND_STYLE: Record<
  UnifiedMileagePoint['kind'],
  { color: string; label: string; radius: number }
> = {
  mot: { color: '#0057FF', label: 'DVSA MOT', radius: 5 },
  independent: { color: '#0F766E', label: 'Experian NMR', radius: 4.5 },
  advert: { color: '#D97706', label: 'Historical Advert', radius: 4.5 },
  service: { color: '#7C3AED', label: 'OEM Service', radius: 5.5 },
};

export const UnifiedMileageServiceChart: FC<{
  motTests: MotTestRecord[];
  independentMileage: IndependentMileageObservation[];
  historicalAdverts: HistoricalAdvertItem[];
  serviceEvents: ManufacturerServiceEvent[];
}> = ({ motTests, independentMileage, historicalAdverts, serviceEvents }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const points = useMemo<UnifiedMileagePoint[]>(() => {
    const raw: UnifiedMileagePoint[] = [];

    for (const t of motTests) {
      if (typeof t.odometerValue === 'number' && t.completedDate) {
        const miles =
          t.odometerUnit === 'KM' ? Math.round(t.odometerValue * 0.621371) : t.odometerValue;
        const d = t.completedDate.slice(0, 10);
        const ts = Date.parse(d);
        if (Number.isFinite(ts)) {
          raw.push({
            date: d,
            ts,
            mileage: miles,
            kind: 'mot',
            label: `MOT ${t.testResult} (${miles.toLocaleString()} mi)`,
          });
        }
      }
    }

    for (const m of independentMileage) {
      const ts = Date.parse(m.date);
      if (Number.isFinite(ts)) {
        raw.push({
          date: m.date.slice(0, 10),
          ts,
          mileage: m.mileage,
          kind: 'independent',
          label: `${m.source} (${m.mileage.toLocaleString()} mi)`,
        });
      }
    }

    for (const a of historicalAdverts) {
      const d = (a.lastSeenDate ?? a.firstSeenDate ?? '').slice(0, 10);
      const ts = Date.parse(d);
      if (typeof a.mileage === 'number' && Number.isFinite(ts)) {
        raw.push({
          date: d,
          ts,
          mileage: a.mileage,
          kind: 'advert',
          label: `Advert ${a.priceGbp ? `£${a.priceGbp.toLocaleString()}` : ''} (${a.mileage.toLocaleString()} mi)`,
        });
      }
    }

    for (const s of serviceEvents) {
      const d = s.date.slice(0, 10);
      const ts = Date.parse(d);
      if (typeof s.mileage === 'number' && Number.isFinite(ts)) {
        raw.push({
          date: d,
          ts,
          mileage: s.mileage,
          kind: 'service',
          label: `${s.serviceType || 'OEM Service'} (${s.mileage.toLocaleString()} mi)`,
        });
      }
    }

    return raw.sort((a, b) => a.ts - b.ts);
  }, [motTests, independentMileage, historicalAdverts, serviceEvents]);

  if (points.length < 2) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
        Not enough dated mileage readings yet to plot a multi-source timeline.
      </div>
    );
  }

  const width = 680;
  const height = 220;
  const padL = 56;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const minTs = points[0]!.ts;
  const maxTs = Math.max(points[points.length - 1]!.ts, minTs + 86_400_000);
  const maxMiles = Math.max(...points.map((p) => p.mileage), 10_000) * 1.1;

  const toX = (ts: number) => padL + ((ts - minTs) / (maxTs - minTs)) * (width - padL - padR);
  const toY = (mi: number) => height - padB - (mi / maxMiles) * (height - padT - padB);

  const linePath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(p.ts).toFixed(1)} ${toY(p.mileage).toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${toX(points[points.length - 1]!.ts).toFixed(1)} ${(height - padB).toFixed(1)} L ${toX(points[0]!.ts).toFixed(1)} ${(height - padB).toFixed(1)} Z`;

  // Detect any rollback segment
  const rollbackSegments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (let i = 1; i < points.length; i++) {
    if (points[i]!.mileage + 250 < points[i - 1]!.mileage) {
      rollbackSegments.push({
        x1: toX(points[i - 1]!.ts),
        y1: toY(points[i - 1]!.mileage),
        x2: toX(points[i]!.ts),
        y2: toY(points[i]!.mileage),
      });
    }
  }

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round((maxMiles * f) / 1000) * 1000);
  const active = hoveredIdx !== null ? points[hoveredIdx] : points[points.length - 1];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          {(Object.entries(KIND_STYLE) as Array<[UnifiedMileagePoint['kind'], { color: string; label: string }]>).map(
            ([k, st]) => (
              <span key={k} className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: st.color }} />
                {st.label}
              </span>
            ),
          )}
        </div>
        {active && (
          <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
            {active.date} · {active.label}
          </span>
        )}
      </div>

      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-56 w-full min-w-[460px]">
          <defs>
            <linearGradient id="caraiMileageArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0057FF" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#0057FF" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {yTicks.map((t) => {
            const y = toY(t);
            return (
              <g key={t}>
                <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#E2E8F0" strokeDasharray="3 3" />
                <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#64748B">
                  {t >= 1000 ? `${Math.round(t / 1000)}k` : t}
                </text>
              </g>
            );
          })}

          <path d={areaPath} fill="url(#caraiMileageArea)" />
          <path d={linePath} fill="none" stroke="#0057FF" strokeWidth="2.5" strokeLinejoin="round" />

          {rollbackSegments.map((seg, i) => (
            <line
              key={i}
              x1={seg.x1}
              y1={seg.y1}
              x2={seg.x2}
              y2={seg.y2}
              stroke="#E11D48"
              strokeWidth="3.5"
            />
          ))}

          {points.map((p, idx) => {
            const st = KIND_STYLE[p.kind];
            const isActive = hoveredIdx === idx;
            return (
              <circle
                key={`${p.date}-${p.kind}-${idx}`}
                cx={toX(p.ts)}
                cy={toY(p.mileage)}
                r={isActive ? st.radius + 2 : st.radius}
                fill={st.color}
                stroke="#FFFFFF"
                strokeWidth="2"
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(idx)}
                onClick={() => setHoveredIdx(idx)}
              />
            );
          })}

          {/* X-axis start/mid/end year labels */}
          {[0, Math.floor(points.length / 2), points.length - 1]
            .filter((v, i, arr) => arr.indexOf(v) === i)
            .map((idx) => (
              <text
                key={idx}
                x={toX(points[idx]!.ts)}
                y={height - 10}
                textAnchor="middle"
                fontSize="10"
                fill="#64748B"
              >
                {points[idx]!.date.slice(0, 7)}
              </text>
            ))}
        </svg>
      </div>
    </div>
  );
};

export const HistoricalPriceChart: FC<{ adverts: HistoricalAdvertItem[] }> = ({ adverts }) => {
  const pts = useMemo(
    () =>
      adverts
        .filter((a) => typeof a.priceGbp === 'number' && (a.lastSeenDate || a.firstSeenDate))
        .map((a) => ({
          date: (a.lastSeenDate ?? a.firstSeenDate ?? '').slice(0, 10),
          price: a.priceGbp!,
          mileage: a.mileage,
          seller: a.sellerName ?? a.dealerType ?? 'Historical listing',
        }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    [adverts],
  );

  if (pts.length < 2) return null;

  const width = 620;
  const height = 180;
  const padL = 62;
  const padR = 24;
  const padT = 18;
  const padB = 34;
  const minP = Math.min(...pts.map((p) => p.price)) * 0.85;
  const maxP = Math.max(...pts.map((p) => p.price)) * 1.1;
  const toX = (i: number) =>
    padL + (i / Math.max(1, pts.length - 1)) * (width - padL - padR);
  const toY = (p: number) =>
    height - padB - ((p - minP) / Math.max(1, maxP - minP)) * (height - padT - padB);

  const pathD = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.price).toFixed(1)}`)
    .join(' ');

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-44 w-full min-w-[420px]">
        {[0, 0.5, 1].map((f) => {
          const val = Math.round((minP + (maxP - minP) * f) / 500) * 500;
          const y = toY(val);
          return (
            <g key={f}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#E2E8F0" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#64748B">
                £{val.toLocaleString()}
              </text>
            </g>
          );
        })}
        <path d={pathD} fill="none" stroke="#0B162C" strokeWidth="2.5" strokeLinejoin="round" />
        {pts.map((p, i) => (
          <g key={`${p.date}-${i}`}>
            <circle cx={toX(i)} cy={toY(p.price)} r="5.5" fill="#0057FF" stroke="#FFFFFF" strokeWidth="2" />
            <text x={toX(i)} y={toY(p.price) - 10} textAnchor="middle" fontSize="10" fontWeight="700" fill="#0F172A">
              £{p.price.toLocaleString()}
            </text>
            <text x={toX(i)} y={height - 10} textAnchor="middle" fontSize="10" fill="#64748B">
              {p.date.slice(0, 7)}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
};

export const DepreciationForecastChart: FC<{ points: BregoValuationPoint[] }> = ({ points }) => {
  const valid = points.filter((p) => typeof p.retailAverage === 'number' || typeof p.tradeAverage === 'number');
  if (valid.length < 2) return null;

  const width = 620;
  const height = 210;
  const padL = 62;
  const padR = 26;
  const padT = 22;
  const padB = 42;

  const allVals = valid.flatMap((p) =>
    [p.retailLow, p.retailAverage, p.retailHigh, p.tradeAverage].filter(
      (v): v is number => typeof v === 'number',
    ),
  );
  const minVal = Math.min(...allVals) * 0.88;
  const maxVal = Math.max(...allVals) * 1.06;

  const toX = (i: number) =>
    padL + (i / Math.max(1, valid.length - 1)) * (width - padL - padR);
  const toY = (v: number) =>
    height - padB - ((v - minVal) / Math.max(1, maxVal - minVal)) * (height - padT - padB);

  const retailLine = valid
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.retailAverage ?? p.tradeAverage ?? minVal).toFixed(1)}`)
    .join(' ');
  const tradeLine = valid
    .filter((p) => typeof p.tradeAverage === 'number')
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.tradeAverage!).toFixed(1)}`)
    .join(' ');

  // Shaded retail high-low band
  const bandPts = valid.filter((p) => typeof p.retailHigh === 'number' && typeof p.retailLow === 'number');
  const bandPath =
    bandPts.length === valid.length
      ? `${valid.map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.retailHigh!).toFixed(1)}`).join(' ')} ${[...valid]
          .reverse()
          .map((p, ri) => `L ${toX(valid.length - 1 - ri).toFixed(1)} ${toY(p.retailLow!).toFixed(1)}`)
          .join(' ')} Z`
      : '';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
          <span className="h-2.5 w-2.5 rounded-full bg-[#0057FF]" />
          Forecast Retail Average (with High/Low band)
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-500" />
          Forecast Trade Average
        </span>
      </div>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-52 w-full min-w-[420px]">
          {[0, 0.5, 1].map((f) => {
            const v = Math.round((minVal + (maxVal - minVal) * f) / 500) * 500;
            const y = toY(v);
            return (
              <g key={f}>
                <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#E2E8F0" strokeDasharray="3 3" />
                <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#64748B">
                  £{v.toLocaleString()}
                </text>
              </g>
            );
          })}
          {bandPath && <path d={bandPath} fill="#0057FF" fillOpacity="0.1" />}
          <path d={retailLine} fill="none" stroke="#0057FF" strokeWidth="2.75" strokeLinejoin="round" />
          {tradeLine && (
            <path
              d={tradeLine}
              fill="none"
              stroke="#64748B"
              strokeWidth="2"
              strokeDasharray="5 4"
              strokeLinejoin="round"
            />
          )}
          {valid.map((p, i) => (
            <g key={`${p.version}-${i}`}>
              {typeof p.retailAverage === 'number' && (
                <>
                  <circle cx={toX(i)} cy={toY(p.retailAverage)} r="5" fill="#0057FF" stroke="#FFFFFF" strokeWidth="2" />
                  <text
                    x={toX(i)}
                    y={toY(p.retailAverage) - 9}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill="#0F172A"
                  >
                    £{p.retailAverage.toLocaleString()}
                  </text>
                </>
              )}
              {typeof p.tradeAverage === 'number' && (
                <circle cx={toX(i)} cy={toY(p.tradeAverage)} r="3.5" fill="#64748B" stroke="#FFFFFF" strokeWidth="1.5" />
              )}
              <text x={toX(i)} y={height - 20} textAnchor="middle" fontSize="10" fontWeight="700" fill="#334155">
                {p.version}
              </text>
              {typeof p.mileage === 'number' && (
                <text x={toX(i)} y={height - 7} textAnchor="middle" fontSize="9" fill="#64748B">
                  {Math.round(p.mileage / 1000)}k mi
                </text>
              )}
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
};

export const ComparablePricingStrip: FC<{
  comparables: ComparableAdvertItem[];
  subjectRetailAvg: number | null;
}> = ({ comparables, subjectRetailAvg }) => {
  const prices = comparables.map((c) => c.priceGbp).filter((p): p is number => typeof p === 'number');
  if (prices.length === 0) return null;

  const all = subjectRetailAvg ? [...prices, subjectRetailAvg] : prices;
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = Math.max(1, max - min);
  const pct = (v: number) => Math.max(2, Math.min(98, ((v - min) / span) * 100));

  return (
    <div className="rounded-2xl border border-slate-200 bg-[#F9FBFF] p-4">
      <div className="flex items-center justify-between text-xs font-bold text-slate-700">
        <span>Market range: £{min.toLocaleString()}</span>
        <span>£{max.toLocaleString()}</span>
      </div>
      <div className="relative mt-4 h-3 rounded-full bg-slate-200">
        {prices.map((p, idx) => (
          <span
            key={idx}
            title={`Comparable listing: £${p.toLocaleString()}`}
            style={{ left: `${pct(p)}%` }}
            className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-slate-600 shadow-xs"
          />
        ))}
        {subjectRetailAvg && (
          <span
            title={`Brego Retail Average: £${subjectRetailAvg.toLocaleString()}`}
            style={{ left: `${pct(subjectRetailAvg)}%` }}
            className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#0057FF] shadow-md"
          />
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
        {subjectRetailAvg && (
          <span className="inline-flex items-center gap-1.5 font-bold text-[#0057FF]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#0057FF]" />
            This car Brego Retail Avg (£{subjectRetailAvg.toLocaleString()})
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-600" />
          Live comparable UK adverts ({prices.length})
        </span>
      </div>
    </div>
  );
};

export const AnnualOwnershipCostChart: FC<{
  annualFuelGbp: number | null;
  annualSmrGbp: number | null;
  annualTaxGbp: number | null;
  annualDepreciationGbp: number | null;
}> = ({ annualFuelGbp, annualSmrGbp, annualTaxGbp, annualDepreciationGbp }) => {
  const segments = [
    { label: 'Est. Annual Depreciation', value: annualDepreciationGbp ?? 0, color: '#0B162C' },
    { label: 'Est. Annual Fuel', value: annualFuelGbp ?? 0, color: '#0057FF' },
    { label: 'Est. Maintenance, Tyres & MOT (SMR)', value: annualSmrGbp ?? 0, color: '#0EA5E9' },
    { label: 'Annual Road Tax (VED)', value: annualTaxGbp ?? 0, color: '#10B981' },
  ].filter((s) => s.value > 0);

  const total = segments.reduce((sum, s) => sum + s.value, 0);
  if (total <= 0) return null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
          Estimated annual running &amp; depreciation profile
        </span>
        <span className="font-display text-2xl font-extrabold text-slate-950">
          £{Math.round(total).toLocaleString()}
          <span className="ml-1 text-xs font-semibold text-slate-500">/ year</span>
        </span>
      </div>

      <div className="flex h-4 w-full overflow-hidden rounded-full bg-slate-100">
        {segments.map((s) => (
          <div
            key={s.label}
            style={{ width: `${(s.value / total) * 100}%`, backgroundColor: s.color }}
            title={`${s.label}: £${Math.round(s.value).toLocaleString()}/yr`}
          />
        ))}
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        {segments.map((s) => (
          <div
            key={s.label}
            className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs"
          >
            <span className="inline-flex items-center gap-2 font-medium text-slate-700">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
              {s.label}
            </span>
            <span className="font-display font-extrabold text-slate-950">
              £{Math.round(s.value).toLocaleString()}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};
