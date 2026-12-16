import { useMemo, useState, type FC } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  FileCode2,
  FileText,
  Search,
  Trash2,
} from 'lucide-react';
import type { ScanHistoryEntry } from '../types/plateIntel';
import { buildDossierJson, buildDossierMarkdown } from '../lib/storage';
import { exportTextDocument } from '../lib/mediaInput';
import { UkPlateBadge } from './UkPlateBadge';

interface HistoryScreenProps {
  entries: ScanHistoryEntry[];
  onOpenEntry: (entry: ScanHistoryEntry) => void;
  onDeleteEntry: (id: string) => void;
  onClearAll: () => void;
}

type HistoryFilter = 'all' | 'flagged' | 'critical';

export const HistoryScreen: FC<HistoryScreenProps> = ({
  entries,
  onOpenEntry,
  onDeleteEntry,
  onClearAll,
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<HistoryFilter>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (filter === 'flagged' && entry.redFlagCount === 0) return false;
      if (filter === 'critical' && entry.criticalFlagCount === 0) return false;
      if (!q) return true;
      return (
        entry.vrm.toLowerCase().includes(q) ||
        entry.normalisedVrm.toLowerCase().includes(q) ||
        entry.make.toLowerCase().includes(q) ||
        entry.model.toLowerCase().includes(q) ||
        entry.colour.toLowerCase().includes(q)
      );
    });
  }, [entries, query, filter]);

  const handleExport = async (entry: ScanHistoryEntry, format: 'md' | 'json') => {
    if (format === 'md') {
      await exportTextDocument({
        fileName: `car-ai-${entry.normalisedVrm.toLowerCase()}.md`,
        content: buildDossierMarkdown(entry),
        mimeType: 'text/markdown;charset=utf-8',
        title: `Car AI Report — ${entry.vrm}`,
      });
    } else {
      await exportTextDocument({
        fileName: `car-ai-${entry.normalisedVrm.toLowerCase()}.json`,
        content: buildDossierJson(entry),
        mimeType: 'application/json;charset=utf-8',
        title: `Car AI JSON — ${entry.vrm}`,
      });
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-5">
      {/* Search & Filter Card */}
      <section className="cv-card space-y-3 rounded-2xl p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by plate, make, or model…"
            className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {(
              [
                ['all', 'All'],
                ['flagged', 'Flagged'],
                ['critical', 'Critical'],
              ] as Array<[HistoryFilter, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`h-8 rounded-full px-3 text-xs font-semibold transition-colors ${
                  filter === id
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {entries.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="text-xs font-semibold text-rose-600 hover:underline"
            >
              Clear all
            </button>
          )}
        </div>
      </section>

      {/* Saved Reports List */}
      {filtered.length === 0 ? (
        <div className="cv-card rounded-3xl p-8 text-center">
          <p className="text-sm font-bold text-slate-700">
            {entries.length === 0 ? 'No saved reports yet' : 'No matching reports'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Completed vehicle checks are automatically saved here for offline access and export.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((entry) => {
            const scannedLabel = new Date(entry.scannedAt).toLocaleString('en-GB', {
              day: '2-digit',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            });

            return (
              <div key={entry.id} className="cv-card rounded-2xl p-4">
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenEntry(entry)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <UkPlateBadge vrm={entry.vrm} size="sm" />
                      {entry.criticalFlagCount > 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700 ring-1 ring-rose-200">
                          <AlertCircle className="h-3 w-3" />
                          {entry.criticalFlagCount} Critical
                        </span>
                      ) : entry.redFlagCount > 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-amber-200">
                          <AlertTriangle className="h-3 w-3" />
                          {entry.redFlagCount} Notice
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                          <CheckCircle2 className="h-3 w-3" />
                          Clean
                        </span>
                      )}
                    </div>

                    <div className="mt-2 truncate text-sm font-bold text-slate-900">
                      {entry.yearOfManufacture ? `${entry.yearOfManufacture} ` : ''}
                      {entry.make} {entry.model}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {entry.colour} · {scannedLabel}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenEntry(entry)}
                    aria-label={`Open ${entry.vrm}`}
                    className="mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-blue-50 hover:text-blue-600"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleExport(entry, 'md')}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-100 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-200/70"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      Export MD
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExport(entry, 'json')}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-100 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-200/70"
                    >
                      <FileCode2 className="h-3.5 w-3.5" />
                      JSON
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onDeleteEntry(entry.id)}
                    aria-label={`Delete ${entry.vrm}`}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
