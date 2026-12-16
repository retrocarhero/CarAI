import { useMemo, useState, type FC } from 'react';
import { AlertCircle, TrendingUp } from 'lucide-react';
import type { MotTestRecord } from '../types/plateIntel';

interface MileageChartProps {
  motTests: MotTestRecord[];
}

interface MileagePoint {
  dateIso: string;
  dateLabel: string;
  miles: number;
  rawValue: number;
  unit: 'MI' | 'KM';
  result: 'PASSED' | 'FAILED';
  deltaFromPrev: number | null;
  isRollback: boolean;
}

function toMiles(value: number, unit?: 'MI' | 'KM'): number {
  return unit === 'KM' ? Math.round(value * 0.621371) : value;
}

export const MileageChart: FC<MileageChartProps> = ({ motTests }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const points = useMemo<MileagePoint[]>(() => {
    const valid = [...motTests]
      .filter(
        (t): t is MotTestRecord & { odometerValue: number } =>
          typeof t.odometerValue === 'number' && Number.isFinite(t.odometerValue),
      )
      .sort(
        (a, b) =>
          new Date(a.completedDate).getTime() - new Date(b.completedDate).getTime(),
      );

    let maxSeen = -1;
    let prevMiles: number | null = null;

    return valid.map((test) => {
      const unit = test.odometerUnit ?? 'MI';
      const miles = toMiles(test.odometerValue, unit);
      const isRollback = maxSeen >= 0 && miles < maxSeen;
      if (miles > maxSeen) maxSeen = miles;
      const deltaFromPrev = prevMiles === null ? null : miles - prevMiles;
      prevMiles = miles;

      const d = new Date(test.completedDate);
      const dateLabel = Number.isNaN(d.getTime())
        ? test.completedDate.slice(0, 10)
        : d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });

      return {
        dateIso: test.completedDate.slice(0, 10),
        dateLabel,
        miles,
        rawValue: test.odometerValue,
        unit,
        result: test.testResult,
        deltaFromPrev,
        isRollback,
      };
    });
  }, [motTests]);

  if (points.length === 0) {
    return (
      <div className="cv-card rounded-2xl p-6 text-center text-sm text-slate-500">
        No MOT odometer readings available yet.
      </div>
    );
  }

  const width = 680;
  const height = 245;
  const padLeft = 56;
  const padRight = 24;
  const padTop = 22;
  const padBottom = 38;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const milesValues = points.map((p) => p.miles);
  const minVal = Math.max(0, Math.floor((Math.min(...milesValues) * 0.85) / 5000) * 5000);
  const maxVal = Math.max(
    minVal + 10000,
    Math.ceil((Math.max(...milesValues) * 1.1) / 5000) * 5000,
  );
  const range = Math.max(1, maxVal - minVal);

  const coords = points.map((point, index) => {
    const x =
      points.length === 1
        ? padLeft + chartW / 2
        : padLeft + (index / (points.length - 1)) * chartW;
    const y = padTop + chartH - ((point.miles - minVal) / range) * chartH;
    return { x, y, point };
  });

  const hasRollback = points.some((p) => p.isRollback);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    value: Math.round(minVal + t * range),
    y: padTop + chartH - t * chartH,
  }));

  const areaPath =
    coords.length > 1
      ? [
          `M ${coords[0]!.x} ${padTop + chartH}`,
          ...coords.map((c) => `L ${c.x} ${c.y}`),
          `L ${coords[coords.length - 1]!.x} ${padTop + chartH}`,
          'Z',
        ].join(' ')
      : '';

  const activeIndex = hoveredIdx ?? coords.length - 1;
  const active = coords[activeIndex] ?? coords[0]!;

  return (
    <div className="cv-card rounded-2xl p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-10 w-10 items-center justify-center rounded-xl ${
              hasRollback
                ? 'bg-rose-50 text-rose-600'
                : 'bg-blue-50 text-blue-600'
            }`}
          >
            {hasRollback ? (
              <AlertCircle className="h-5 w-5" />
            ) : (
              <TrendingUp className="h-5 w-5" />
            )}
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Mileage History</h3>
            <p className="text-xs text-slate-500">
              {hasRollback
                ? 'Rollback detected — red segment shows dropped reading'
                : `${points.length} verified MOT odometer records`}
            </p>
          </div>
        </div>

        {/* Selected reading pill */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-1.5 text-right">
          <div className="text-[11px] font-medium text-slate-500">
            {active.point.dateIso} · {active.point.result === 'PASSED' ? 'Pass' : 'Fail'}
          </div>
          <div className="flex items-baseline justify-end gap-2">
            <span className="text-sm font-bold text-slate-900">
              {active.point.miles.toLocaleString()} mi
            </span>
            {active.point.deltaFromPrev !== null && (
              <span
                className={`text-xs font-semibold ${
                  active.point.deltaFromPrev < 0 ? 'text-rose-600' : 'text-emerald-600'
                }`}
              >
                {active.point.deltaFromPrev >= 0 ? '+' : ''}
                {active.point.deltaFromPrev.toLocaleString()}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full min-w-[360px] select-none"
          role="img"
          aria-label="MOT mileage progression chart"
        >
          <defs>
            <linearGradient id="cvMileageFill" x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="0%"
                stopColor={hasRollback ? '#E11D48' : '#2563EB'}
                stopOpacity="0.14"
              />
              <stop
                offset="100%"
                stopColor={hasRollback ? '#E11D48' : '#2563EB'}
                stopOpacity="0.01"
              />
            </linearGradient>
          </defs>

          {/* Subtle light horizontal grid lines */}
          {yTicks.map((tick) => (
            <g key={tick.value}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={tick.y}
                y2={tick.y}
                stroke="#E2E8F0"
                strokeDasharray="4 4"
              />
              <text
                x={padLeft - 10}
                y={tick.y + 4}
                textAnchor="end"
                fill="#64748B"
                fontSize="11"
                fontFamily="Inter, system-ui, sans-serif"
              >
                {tick.value >= 1000 ? `${Math.round(tick.value / 1000)}k` : tick.value}
              </text>
            </g>
          ))}

          {/* Area fill */}
          {areaPath && <path d={areaPath} fill="url(#cvMileageFill)" />}

          {/* Connecting line segments */}
          {coords.slice(1).map((curr, idx) => {
            const prev = coords[idx]!;
            const isDrop = curr.point.miles < prev.point.miles;
            return (
              <line
                key={`${prev.point.dateIso}-${curr.point.dateIso}-${idx}`}
                x1={prev.x}
                y1={prev.y}
                x2={curr.x}
                y2={curr.y}
                stroke={isDrop ? '#E11D48' : '#2563EB'}
                strokeWidth={isDrop ? 3.5 : 2.8}
                strokeDasharray={isDrop ? '7 4' : undefined}
                strokeLinecap="round"
              />
            );
          })}

          {/* Interactive data points */}
          {coords.map((item, idx) => {
            const isActive = idx === activeIndex;
            const pointColor = item.point.isRollback
              ? '#E11D48'
              : item.point.result === 'FAILED'
                ? '#D97706'
                : '#2563EB';

            return (
              <g
                key={`${item.point.dateIso}-${idx}`}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(idx)}
                onClick={() => setHoveredIdx(idx)}
              >
                <circle cx={item.x} cy={item.y} r={20} fill="transparent" />

                {isActive && (
                  <line
                    x1={item.x}
                    x2={item.x}
                    y1={padTop}
                    y2={padTop + chartH}
                    stroke={pointColor}
                    strokeOpacity="0.28"
                    strokeDasharray="3 3"
                  />
                )}

                <circle
                  cx={item.x}
                  cy={item.y}
                  r={isActive ? 7 : 5}
                  fill="#FFFFFF"
                  stroke={pointColor}
                  strokeWidth={isActive ? 3.5 : 2.5}
                />

                <text
                  x={item.x}
                  y={height - 12}
                  textAnchor="middle"
                  fill={isActive ? '#0F172A' : '#64748B'}
                  fontSize="11"
                  fontWeight={isActive ? '600' : '400'}
                  fontFamily="Inter, system-ui, sans-serif"
                >
                  {item.point.dateLabel}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-blue-600" />
          MOT Pass
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
          MOT Fail
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-600" />
          Mileage Rollback
        </span>
      </div>
    </div>
  );
};
