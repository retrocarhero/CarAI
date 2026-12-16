import { useMemo, useState, type DragEvent, type FC, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Edit3,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  Plus,
  Search,
  Sparkles,
  Star,
  X,
  Zap,
} from 'lucide-react';
import type {
  OptimisedImageResult,
  PipelineStageStatus,
  PlateCandidate,
  ScanBatchItem,
} from '../types/plateIntel';
import { formatByteSize } from '../lib/imageOptimiser';
import { formatUkVrm, normaliseVrm, parseBatchVrmInput } from '../lib/vrm';
import type { TradeWatchlistItem } from '../lib/tradeWatchlist';
import { UkPlateBadge } from './UkPlateBadge';
import { ForecourtRadar } from './ForecourtRadar';

interface CaptureScreenProps {
  candidates: PlateCandidate[];
  batchItems: ScanBatchItem[];
  lastImage: OptimisedImageResult | null;
  isExtracting: boolean;
  ocrError: string | null;
  onDismissOcrError: () => void;
  burstMode: boolean;
  onToggleBurstMode: () => void;
  canAccessTradePro: boolean;
  onUnlockTradePro: () => void;
  onCameraSnap: () => void;
  onGalleryPick: () => void;
  onDropFiles: (event: DragEvent<HTMLDivElement>) => void;
  onLoadDemoForecourt: () => void;
  onManualBatchSubmit: (rawInput: string) => void;
  onUpdateCandidateVrm: (id: string, nextVrm: string) => void;
  onRemoveCandidate: (id: string) => void;
  onAddManualCandidate: (vrm: string, hint: string) => void;
  onRunConfirmedLookup: () => void;
  onClearTriage: () => void;
  onOpenDossier: (itemId: string) => void;
  watchlist: TradeWatchlistItem[];
  onToggleWatchlist: (item: ScanBatchItem) => void;
}

function StageDot({ label, status }: { label: string; status: PipelineStageStatus }) {
  const styles: Record<PipelineStageStatus, string> = {
    idle: 'bg-slate-100 text-slate-400',
    pending: 'bg-slate-100 text-slate-500',
    running: 'bg-blue-50 text-blue-700',
    success: 'bg-emerald-50 text-emerald-700',
    partial: 'bg-amber-50 text-amber-700',
    error: 'bg-rose-50 text-rose-700',
  };

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${styles[status]}`}
    >
      {status === 'running' && <Loader2 className="h-3 w-3 animate-spin" />}
      {status === 'success' && <CheckCircle2 className="h-3 w-3" />}
      {status === 'partial' && <AlertTriangle className="h-3 w-3" />}
      {status === 'error' && <AlertCircle className="h-3 w-3" />}
      <span>{label}</span>
    </span>
  );
}

export const CaptureScreen: FC<CaptureScreenProps> = ({
  candidates,
  batchItems,
  lastImage,
  isExtracting,
  ocrError,
  onDismissOcrError,
  burstMode,
  onToggleBurstMode,
  canAccessTradePro,
  onUnlockTradePro,
  onCameraSnap,
  onGalleryPick,
  onDropFiles,
  onLoadDemoForecourt,
  onManualBatchSubmit,
  onUpdateCandidateVrm,
  onRemoveCandidate,
  onAddManualCandidate,
  onRunConfirmedLookup,
  onClearTriage,
  onOpenDossier,
  watchlist,
  onToggleWatchlist,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);
  const [isBatchTextMode, setIsBatchTextMode] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [showAddMissed, setShowAddMissed] = useState(false);
  const [missedVrm, setMissedVrm] = useState('');
  const [missedHint, setMissedHint] = useState('');

  const parsedManualCount = useMemo(
    () => parseBatchVrmInput(manualInput).length,
    [manualInput],
  );

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (parsedManualCount === 0) return;
    onManualBatchSubmit(manualInput);
    setManualInput('');
  };

  const handleSaveEdit = (id: string) => {
    const clean = normaliseVrm(editValue);
    if (clean.length >= 2) {
      onUpdateCandidateVrm(id, clean);
    }
    setEditingId(null);
    setEditValue('');
  };

  const handleAddMissedSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = normaliseVrm(missedVrm);
    if (clean.length < 2) return;
    onAddManualCandidate(clean, missedHint.trim() || 'Added manually');
    setMissedVrm('');
    setMissedHint('');
    setShowAddMissed(false);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        onDropFiles(e);
      }}
      className="mx-auto max-w-3xl space-y-5 px-4 py-5"
    >
      {/* Hero CarVertical-style Check Card */}
      <section
        className={`cv-card rounded-3xl p-5 transition-all sm:p-6 ${
          isDragOver ? 'ring-2 ring-blue-500 bg-blue-50/40' : ''
        }`}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">
              Check any UK vehicle
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Scan a photo with one or more cars, or enter a registration below.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setIsBatchTextMode((v) => !v)}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
              isBatchTextMode
                ? 'border-blue-200 bg-blue-50 text-blue-700'
                : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
            }`}
          >
            {isBatchTextMode ? 'Single Plate' : 'Batch List'}
          </button>
        </div>

        {/* Interactive UK Yellow Plate Input */}
        <form onSubmit={handleManualSubmit} className="space-y-3">
          {!isBatchTextMode ? (
            <div className="flex h-14 overflow-hidden rounded-2xl border-2 border-slate-900/15 bg-[#FFD426] shadow-xs focus-within:border-blue-600 focus-within:ring-4 focus-within:ring-blue-600/15">
              <div className="flex w-11 shrink-0 flex-col items-center justify-end bg-[#1849C6] pb-2 text-[11px] font-extrabold text-white">
                UK
              </div>
              <input
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value.toUpperCase())}
                placeholder="ENTER REG  e.g. YN67 KXF"
                aria-label="Enter UK vehicle registration"
                maxLength={10}
                className="uk-plate-font w-full bg-transparent px-4 text-center text-xl uppercase text-slate-950 placeholder:font-sans placeholder:text-sm placeholder:font-semibold placeholder:tracking-normal placeholder:text-slate-900/45 focus:outline-none sm:text-2xl"
              />
            </div>
          ) : (
            <textarea
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value.toUpperCase())}
              rows={3}
              placeholder={'YN67 KXF, BD15 VTR\nGX19 PWO'}
              aria-label="Enter multiple UK registrations"
              className="uk-plate-font w-full rounded-2xl border border-slate-300 bg-slate-50 p-3.5 text-base uppercase text-slate-900 placeholder:font-sans placeholder:text-sm placeholder:normal-case placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-600/10"
            />
          )}

          <button
            type="submit"
            disabled={parsedManualCount === 0}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 text-sm font-bold text-white shadow-sm shadow-blue-600/25 transition-all hover:bg-blue-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none"
          >
            <Search className="h-4 w-4" />
            <span>
              {parsedManualCount > 1
                ? `Get ${parsedManualCount} Vehicle Reports`
                : 'Get Vehicle Report'}
            </span>
          </button>
        </form>

        {/* Divider */}
        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-slate-200" />
          <span className="text-xs font-medium text-slate-400">or scan with camera</span>
          <div className="h-px flex-1 bg-slate-200" />
        </div>

        {/* Camera & Photo Actions */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={isExtracting}
            onClick={onCameraSnap}
            className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-4 text-sm font-bold text-blue-700 transition-colors hover:bg-blue-100 active:scale-[0.99] disabled:opacity-50"
          >
            <Camera className="h-5 w-5" />
            <span>{burstMode ? 'Snap Burst' : 'Scan Plate'}</span>
          </button>

          <button
            type="button"
            disabled={isExtracting}
            onClick={onGalleryPick}
            className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 active:scale-[0.99] disabled:opacity-50"
          >
            <ImagePlus className="h-5 w-5 text-slate-500" />
            <span>Photo Gallery</span>
          </button>
        </div>

        {/* Compact secondary controls: Burst + Forecourt Demo */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={onToggleBurstMode}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
              burstMode
                ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            {canAccessTradePro ? (
              <Zap className="h-3.5 w-3.5" />
            ) : (
              <Lock className="h-3.5 w-3.5 text-amber-600" />
            )}
            <span>
              {burstMode ? 'Rapid Burst ON' : canAccessTradePro ? 'Rapid Burst' : 'Rapid Burst (Pro)'}
            </span>
          </button>

          <button
            type="button"
            disabled={isExtracting}
            onClick={onLoadDemoForecourt}
            className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-50 disabled:opacity-50"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Try 3-Car Demo Scan</span>
          </button>
        </div>

        {/* Stage A Error Banner */}
        {ocrError && (
          <div
            role="alert"
            className="mt-4 flex items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div>
                <div className="font-bold">Could not scan photo</div>
                <p className="mt-0.5 text-rose-700">{ocrError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onDismissOcrError}
              aria-label="Dismiss scan error"
              className="rounded-lg p-1 text-rose-500 hover:bg-rose-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Active OCR Spinner */}
        {isExtracting && (
          <div className="mt-4 flex items-center gap-3 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
            <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
            <div>
              <div className="font-semibold">Detecting number plates…</div>
              <div className="text-xs text-blue-700">Reading all visible vehicles in frame</div>
            </div>
          </div>
        )}

        {/* Last Optimised Photo Strip */}
        {lastImage && !isExtracting && (
          <div className="mt-4 flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-2.5">
            <img
              src={lastImage.dataUrl}
              alt={lastImage.fileName}
              className="h-12 w-16 rounded-xl border border-slate-200 object-cover"
            />
            <div className="min-w-0 flex-1 text-xs">
              <div className="truncate font-semibold text-slate-800">{lastImage.fileName}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {lastImage.width}×{lastImage.height}px · {formatByteSize(lastImage.optimisedBytes)} ·{' '}
                {lastImage.durationMs}ms
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Stage A.4: Detected Plates Triage Sheet */}
      {candidates.length > 0 && (
        <section className="cv-card rounded-3xl p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-blue-600" />
                <h2 className="text-base font-bold text-slate-900">
                  {candidates.length} Plate{candidates.length === 1 ? '' : 's'} Found
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Tap any plate to fix a character, or remove background cars.
              </p>
            </div>

            <button
              type="button"
              onClick={onClearTriage}
              className="text-xs font-semibold text-slate-500 hover:text-rose-600"
            >
              Clear
            </button>
          </div>

          <div className="space-y-2.5">
            {candidates.map((cand) => {
              const isEditing = editingId === cand.id;
              const confidencePct = Math.round(cand.confidence * 100);
              const isHighConf = cand.confidence >= 0.92 && !cand.ambiguousChars;

              return (
                <div
                  key={cand.id}
                  className={`flex flex-col gap-2.5 rounded-2xl border p-3.5 ${
                    cand.ambiguousChars
                      ? 'border-amber-200 bg-amber-50/50'
                      : 'border-slate-200/80 bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    {isEditing ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editValue}
                          autoFocus
                          onChange={(e) => setEditValue(e.target.value.toUpperCase())}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveEdit(cand.id);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          className="uk-plate-font h-9 w-36 rounded-lg border border-blue-500 bg-white px-2.5 text-sm uppercase text-slate-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(cand.id)}
                          aria-label="Save plate"
                          className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(cand.id);
                          setEditValue(cand.formatted);
                        }}
                        className="group flex items-center gap-2 text-left"
                      >
                        <UkPlateBadge vrm={cand.formatted} size="md" />
                        <Edit3 className="h-3.5 w-3.5 text-slate-400 group-hover:text-blue-600" />
                      </button>
                    )}

                    <div className="flex items-center gap-2">
                      {isHighConf ? (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                          {confidencePct}%
                        </span>
                      ) : (
                        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                          Check 0/O · {confidencePct}%
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemoveCandidate(cand.id)}
                        aria-label={`Remove ${cand.formatted}`}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-white hover:text-rose-600"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">{cand.vehicleHint}</p>
                </div>
              );
            })}
          </div>

          {showAddMissed && (
            <form
              onSubmit={handleAddMissedSubmit}
              className="mt-3 flex flex-col gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 sm:flex-row"
            >
              <input
                type="text"
                value={missedVrm}
                onChange={(e) => setMissedVrm(e.target.value.toUpperCase())}
                placeholder="e.g. AB12 CDE"
                className="uk-plate-font h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm uppercase text-slate-900 focus:border-blue-600 focus:outline-none sm:w-40"
              />
              <input
                type="text"
                value={missedHint}
                onChange={(e) => setMissedHint(e.target.value)}
                placeholder="Vehicle note (optional)"
                className="h-10 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="submit"
                className="h-10 rounded-xl bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800"
              >
                Add
              </button>
            </form>
          )}

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={() => setShowAddMissed((v) => !v)}
              className="flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-4 w-4" />
              <span>Add Missed Plate</span>
            </button>
            <button
              type="button"
              onClick={onRunConfirmedLookup}
              className="flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 text-sm font-bold text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700"
            >
              <span>Run Full Report ({candidates.length})</span>
            </button>
          </div>
        </section>
      )}

      {/* Trade Pro: Forecourt & Auction Radar (auto-appears when 2+ cars scanned) */}
      <ForecourtRadar
        batchItems={batchItems}
        watchlist={watchlist}
        canAccessTradePro={canAccessTradePro}
        onUnlockTradePro={onUnlockTradePro}
        onToggleWatchlist={onToggleWatchlist}
        onOpenDossier={onOpenDossier}
      />

      {/* Saved Trade Watchlist Strip */}
      {watchlist.length > 0 && (
        <section className="cv-card rounded-3xl p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
              <Star className="h-4 w-4 fill-amber-400 text-amber-500" />
              <span>Trade Watchlist ({watchlist.length})</span>
            </div>
            <span className="text-[11px] text-slate-400">Tap a plate to re-check</span>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {watchlist.map((w) => (
              <button
                key={w.normalisedVrm}
                type="button"
                onClick={() => onManualBatchSubmit(w.normalisedVrm)}
                className="flex shrink-0 items-center gap-2 rounded-xl border border-amber-200/80 bg-amber-50/50 px-3 py-2 text-left hover:bg-amber-50"
              >
                <UkPlateBadge vrm={w.formattedVrm} size="sm" />
                <div className="text-[11px]">
                  <div className="max-w-[140px] truncate font-bold text-slate-900">
                    {w.vehicleTitle}
                  </div>
                  {w.targetBidGbp && (
                    <div className="font-mono text-[10px] font-semibold text-emerald-700">
                      Target £{w.targetBidGbp.toLocaleString('en-GB')}
                    </div>
                  )}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Active Batch Queue */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-bold text-slate-900">
            Recent Scan Queue {batchItems.length > 0 ? `(${batchItems.length})` : ''}
          </h2>
          {batchItems.length > 0 && (
            <span className="text-xs font-medium text-slate-500">Tap any card to open report</span>
          )}
        </div>

        {batchItems.length === 0 ? (
          <div className="cv-card rounded-3xl p-6 text-center">
            <p className="text-sm font-semibold text-slate-700">Ready to check vehicles</p>
            <p className="mt-1 text-xs text-slate-500">
              Enter a UK plate above, scan a photo, or tap{' '}
              <button
                type="button"
                onClick={onLoadDemoForecourt}
                className="font-semibold text-blue-600 hover:underline"
              >
                Try 3-Car Demo Scan
              </button>{' '}
              to preview a full report.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {batchItems.map((item) => {
              const dvla = item.vehicleData?.dvla;
              const dvsa = item.vehicleData?.dvsa;
              const flags = item.vehicleData?.redFlags ?? [];
              const criticalCount = flags.filter((f) => f.severity === 'critical').length;
              const warningCount = flags.filter((f) => f.severity === 'warning').length;
              const mentionCount =
                (item.osintData?.adverts?.length ?? 0) +
                  (item.osintData?.sightings?.length ?? 0) ||
                (item.osintData?.mentions.length ?? 0);

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onOpenDossier(item.id)}
                  className="cv-card group flex w-full items-center justify-between gap-3 rounded-2xl p-4 text-left transition-all hover:border-blue-300 active:scale-[0.995]"
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <UkPlateBadge vrm={formatUkVrm(item.candidate.normalised)} size="sm" />
                      {item.salvageData?.salvageFound && (
                        <span className="rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                          Salvage Hit
                        </span>
                      )}
                      {criticalCount > 0 ? (
                        <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700 ring-1 ring-rose-200">
                          {criticalCount} Critical Risk{criticalCount === 1 ? '' : 's'}
                        </span>
                      ) : warningCount > 0 ? (
                        <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-amber-200">
                          {warningCount} Notice{warningCount === 1 ? '' : 's'}
                        </span>
                      ) : item.stages.vehicle === 'success' ? (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                          Clean Record
                        </span>
                      ) : null}
                    </div>

                    <div>
                      <div className="truncate text-sm font-bold text-slate-900">
                        {dvla || dvsa
                          ? `${dvla?.yearOfManufacture ?? dvsa?.firstUsedDate?.slice(0, 4) ?? ''} ${dvla?.make ?? dvsa?.make ?? ''} ${dvsa?.model ?? ''}`.trim()
                          : item.candidate.vehicleHint || 'Fetching vehicle details…'}
                      </div>
                      {(dvla || dvsa) && (
                        <div className="text-xs text-slate-500">
                          {[
                            dvla?.colour ?? dvsa?.primaryColour,
                            dvla?.fuelType ?? dvsa?.fuelType,
                            dvla?.engineCapacity ? `${dvla.engineCapacity}cc` : null,
                            item.stages.osint === 'success' ? `${mentionCount} web hits` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <StageDot label="DVLA/MOT" status={item.stages.vehicle} />
                      <StageDot label="Provenance" status={item.stages.provenance} />
                      <StageDot label="Salvage" status={item.stages.salvage} />
                      <StageDot label="Web OSINT" status={item.stages.osint} />
                    </div>
                  </div>

                  <ChevronRight className="h-5 w-5 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-600" />
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
