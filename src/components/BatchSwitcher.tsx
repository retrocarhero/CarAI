import type { FC } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import type { ScanBatchItem } from '../types/plateIntel';
import { UkPlateBadge } from './UkPlateBadge';

interface BatchSwitcherProps {
  items: ScanBatchItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export const BatchSwitcher: FC<BatchSwitcherProps> = ({
  items,
  selectedId,
  onSelect,
}) => {
  if (items.length <= 1) return null;

  return (
    <div className="border-b border-slate-200/80 bg-white">
      <div className="mx-auto max-w-3xl px-4 py-2.5">
        <div className="no-scrollbar flex gap-2 overflow-x-auto">
          {items.map((item) => {
            const isSelected = item.id === selectedId;
            const isLoading =
              item.stages.vehicle === 'running' ||
              item.stages.osint === 'running' ||
              item.stages.vehicle === 'pending';
            const flags = item.vehicleData?.redFlags ?? [];
            const criticalCount = flags.filter((f) => f.severity === 'critical').length;
            const warningCount = flags.filter((f) => f.severity === 'warning').length;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={`flex shrink-0 items-center gap-2 rounded-full border py-1 pl-1.5 pr-3 transition-all ${
                  isSelected
                    ? 'border-blue-600 bg-blue-50/70 shadow-xs'
                    : 'border-slate-200 bg-slate-50 hover:border-slate-300 hover:bg-white'
                }`}
              >
                <UkPlateBadge vrm={item.candidate.formatted} size="sm" showUkBand={false} />
                {isLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
                ) : criticalCount > 0 ? (
                  <span className="inline-flex items-center gap-0.5 text-xs font-bold text-rose-600">
                    <AlertCircle className="h-3.5 w-3.5" />
                    {criticalCount}
                  </span>
                ) : warningCount > 0 ? (
                  <span className="inline-flex items-center gap-0.5 text-xs font-bold text-amber-600">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {warningCount}
                  </span>
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
