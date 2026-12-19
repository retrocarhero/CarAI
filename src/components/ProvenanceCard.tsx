import { type FC } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  Globe2,
  Landmark,
  Loader2,
  Lock,
  Palette,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { ScanBatchItem } from '../types/plateIntel';

interface ProvenanceCardProps {
  item: ScanBatchItem;
  canAccessPaid: boolean;
  isVehicleUnlocked?: boolean;
  onUnlock: () => void;
  onRunPaidCheck: (itemId: string) => void;
  onRetryProvenance: (itemId: string) => void;
}

export const ProvenanceCard: FC<ProvenanceCardProps> = ({
  item,
  canAccessPaid,
  isVehicleUnlocked = false,
  onUnlock,
  onRunPaidCheck,
  onRetryProvenance,
}) => {
  const res = item.provenanceData;
  const prov = res?.provenance ?? null;
  const partialErrors = res?.errors ?? [];
  const isLoading =
    item.stages.provenance === 'running' || item.stages.provenance === 'pending';
  const showLockedTeaser = !canAccessPaid && !prov && !isLoading;
  const checkedTimeLabel = res?.checkedAt
    ? new Date(res.checkedAt).toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  const hasCritical = Boolean(
    prov &&
      (prov.financeCount > 0 ||
        prov.stolenCount > 0 ||
        prov.writeOffCount > 0 ||
        prov.isScrapped ||
        prov.highRiskCount > 0),
  );

  return (
    <section
      className={`rounded-2xl border p-5 ${
        hasCritical
          ? 'border-rose-200 bg-rose-50/50'
          : item.stages.provenance === 'error'
            ? 'border-amber-200 bg-amber-50/50'
            : 'cv-card border-slate-200/80'
      }`}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div
            className={`flex h-8 w-8 items-center justify-center rounded-xl ${
              hasCritical
                ? 'bg-rose-100 text-rose-600'
                : 'bg-blue-50 text-blue-600'
            }`}
          >
            {hasCritical ? (
              <ShieldAlert className="h-4 w-4" />
            ) : (
              <ShieldCheck className="h-4 w-4" />
            )}
          </div>
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">
              Official UK Provenance Check (Experian AutoCheck)
            </h2>
            <p className="text-[11px] text-slate-500">
              Outstanding Finance, Stolen (PNC), Insurance Write-Off (MIAFTR) &amp; Keeper History
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
            Official Bureau
          </span>
          {res?.sandboxMode && (
            <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 ring-1 ring-blue-200">
              Sandbox Mode
            </span>
          )}
          {res?.cached && (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
              Cached
            </span>
          )}
          {prov && !hasCritical && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200">
              <CheckCircle2 className="h-3 w-3" />
              No issues recorded
            </span>
          )}
          {prov && hasCritical && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
              <AlertCircle className="h-3 w-3" />
              Alerts Found
            </span>
          )}
        </div>
      </div>

      {showLockedTeaser ? (
        <div className="space-y-3">
          <div
            aria-hidden="true"
            className="pointer-events-none grid select-none grid-cols-2 gap-2 blur-[4px] opacity-75 sm:grid-cols-3"
          >
            {[
              ['Finance', 'Checked across UK lenders'],
              ['Stolen (PNC)', 'Police register verified'],
              ['Write-Off (MIAFTR)', 'Cat A / B / S / N check'],
              ['Scrap / Import', 'DVLA & border markers'],
              ['Keepers', 'Owner & V5C count'],
              ['Plates & Colour', 'Transfer & repaint log'],
            ].map(([label, desc]) => (
              <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-[11px] font-semibold text-slate-500">{label}</div>
                <div className="mt-1 text-xs font-extrabold text-slate-800">{desc}</div>
              </div>
            ))}
          </div>
          <div className="flex flex-col items-stretch justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/80 p-3.5 sm:flex-row sm:items-center">
            <div className="text-xs text-slate-700">
              <strong className="text-slate-900">Protect yourself from finance, theft &amp; write-offs.</strong>{' '}
              Unlock instant Experian AutoCheck provenance on {item.candidate.formatted}.
            </div>
            <button
              type="button"
              onClick={onUnlock}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white hover:bg-blue-700"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Unlock Provenance</span>
            </button>
          </div>
        </div>
      ) : isLoading ? (
        <div className="flex items-center gap-2.5 rounded-xl bg-blue-50/70 px-3.5 py-3 text-xs font-medium text-blue-700">
          <Loader2 className="h-4 w-4 animate-spin shrink-0" />
          <span>Checking Experian Finance, Police Stolen (PNC) &amp; MIAFTR Write-Off registers…</span>
        </div>
      ) : item.stages.provenance === 'error' || item.provenanceError ? (
        <div className="space-y-2.5">
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-white/90 p-3 text-xs text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="font-bold">Official Provenance check unavailable</div>
              <p className="break-words font-mono text-[11px] leading-relaxed text-amber-900">
                {item.provenanceError || 'Unable to reach vehicle-provenance Edge Function.'}
              </p>
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => onRetryProvenance(item.id)}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-amber-600 px-3 text-xs font-bold text-white hover:bg-amber-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry Provenance</span>
            </button>
          </div>
        </div>
      ) : partialErrors.length > 0 && !prov ? (
        <div className="space-y-2.5">
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-white/90 p-3 text-xs text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="font-bold">
                Experian Provenance Incomplete — Do Not Assume Clear
              </div>
              <p className="break-words font-mono text-[11px] leading-relaxed text-amber-900">
                {partialErrors.join(' | ')}
              </p>
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => onRetryProvenance(item.id)}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-amber-600 px-3 text-xs font-bold text-white hover:bg-amber-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry Provenance</span>
            </button>
          </div>
        </div>
      ) : res?.sandboxBlockedRealPlate ? (
        <div className="flex items-start gap-3 rounded-2xl border border-blue-200 bg-blue-50/70 px-4 py-3">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
          <div>
            <div className="text-xs font-bold text-slate-900">
              Experian AutoCheck is in Sandbox Mode
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
              One Auto API Sandbox returns hardcoded mock Finance, Stolen &amp; Write-Off alerts for
              every registration, so fictional alerts are blocked on real cars. Search{' '}
              <span className="font-mono font-bold text-slate-800">AB21 ABC</span> to preview the
              full live Experian Provenance Passport, or switch{' '}
              <span className="font-mono">ONE_AUTO_API_BASE_URL</span> to{' '}
              <span className="font-mono">https://api.oneautoapi.com</span> for live UK checks.
            </p>
          </div>
        </div>
      ) : prov ? (
        <div className="space-y-3.5">
          {/* 6-Tile Provenance Passport Grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {/* 1. Outstanding Finance */}
            <div
              className={`rounded-xl border p-3 ${
                prov.financeCount > 0
                  ? 'border-rose-200 bg-white'
                  : 'border-emerald-200/80 bg-emerald-50/50'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <Landmark className="h-3.5 w-3.5" />
                <span>Finance</span>
              </div>
              <div
                className={`mt-1 text-xs font-extrabold ${
                  prov.financeCount > 0 ? 'text-rose-700' : 'text-emerald-800'
                }`}
              >
                {prov.financeCount > 0
                  ? `${prov.financeCount} Active Agreement${prov.financeCount === 1 ? '' : 's'}`
                  : 'No Finance Recorded'}
              </div>
            </div>

            {/* 2. Stolen PNC */}
            <div
              className={`rounded-xl border p-3 ${
                prov.stolenCount > 0
                  ? 'border-rose-200 bg-white'
                  : 'border-emerald-200/80 bg-emerald-50/50'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>Stolen (PNC)</span>
              </div>
              <div
                className={`mt-1 text-xs font-extrabold ${
                  prov.stolenCount > 0 ? 'text-rose-700' : 'text-emerald-800'
                }`}
              >
                {prov.stolenCount > 0 ? 'STOLEN MARKER' : 'Not Reported Stolen'}
              </div>
            </div>

            {/* 3. MIAFTR Write-Off */}
            <div
              className={`rounded-xl border p-3 ${
                prov.writeOffCount > 0
                  ? 'border-rose-200 bg-white'
                  : 'border-emerald-200/80 bg-emerald-50/50'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>Write-Off (MIAFTR)</span>
              </div>
              <div
                className={`mt-1 text-xs font-extrabold ${
                  prov.writeOffCount > 0 ? 'text-rose-700' : 'text-emerald-800'
                }`}
              >
                {prov.writeOffCount > 0
                  ? prov.writeOffItems[0]?.category
                    ? `Category ${prov.writeOffItems[0].category} Loss`
                    : `${prov.writeOffCount} Insurance Loss`
                  : 'No Write-Off Recorded'}
              </div>
            </div>

            {/* 4. Scrapped / Import / Export */}
            <div
              className={`rounded-xl border p-3 ${
                prov.isScrapped
                  ? 'border-rose-200 bg-white'
                  : prov.isImported || prov.isExported || prov.wasExported
                    ? 'border-amber-200 bg-amber-50/50'
                    : 'border-emerald-200/80 bg-emerald-50/50'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <Globe2 className="h-3.5 w-3.5" />
                <span>Scrap / Import</span>
              </div>
              <div
                className={`mt-1 text-xs font-extrabold ${
                  prov.isScrapped
                    ? 'text-rose-700'
                    : prov.isImported || prov.isExported || prov.wasExported
                      ? 'text-amber-800'
                      : 'text-emerald-800'
                }`}
              >
                {[
                  prov.isScrapped ? 'Scrapped' : null,
                  prov.isImported ? (prov.isNonEuImport ? 'Non-EU Import' : 'Imported') : null,
                  prov.isExported ? 'Exported' : prov.wasExported ? 'Prev. Exported' : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'UK Domestic · Active'}
              </div>
            </div>

            {/* 5. Keepers & V5C */}
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <Users className="h-3.5 w-3.5" />
                <span>Keepers</span>
              </div>
              <div className="mt-1 text-xs font-extrabold text-slate-900">
                {prov.keeperChanges[0]?.previousKeepersCount !== null &&
                prov.keeperChanges[0]?.previousKeepersCount !== undefined
                  ? `${prov.keeperChanges[0].previousKeepersCount} Previous Keeper${
                      prov.keeperChanges[0].previousKeepersCount === 1 ? '' : 's'
                    }`
                  : `${prov.keeperChangesCount} Keeper Change${
                      prov.keeperChangesCount === 1 ? '' : 's'
                    }`}
              </div>
            </div>

            {/* 6. Plate & Colour Changes */}
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <Palette className="h-3.5 w-3.5" />
                <span>Plates &amp; Colour</span>
              </div>
              <div className="mt-1 text-xs font-extrabold text-slate-900">
                {prov.plateTransfersCount} plate · {prov.colourChangesCount} colour
              </div>
            </div>
          </div>

          {/* Detailed Alert Cards when Serious Provenance Markers Exist */}
          {prov.stolenItems.map((st, idx) => (
            <div
              key={`st-${idx}`}
              className="rounded-xl border border-rose-300 bg-rose-100/80 p-3.5 text-xs text-rose-950"
            >
              <div className="font-extrabold">
                STOLEN VEHICLE ALERT — {st.policeForce ?? 'Police National Computer'}
              </div>
              <p className="mt-0.5 text-rose-900">
                Reported stolen{st.dateReported ? ` on ${st.dateReported}` : ''}.
                {st.contactNumber ? ` Contact: ${st.contactNumber}.` : ''} Do NOT purchase this
                vehicle.
              </p>
            </div>
          ))}

          {prov.financeItems.map((fin, idx) => (
            <div
              key={`fin-${idx}`}
              className="rounded-xl border border-rose-200 bg-white p-3.5 text-xs text-slate-800"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-extrabold text-rose-800">
                  Outstanding Finance: {fin.financeCompany ?? 'Recorded Lender'}
                </span>
                {fin.financeType && (
                  <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 ring-1 ring-rose-200">
                    {fin.financeType}
                  </span>
                )}
              </div>
              <p className="mt-1 text-slate-600">
                {[
                  fin.agreementNumber ? `Agreement: ${fin.agreementNumber}` : null,
                  fin.startDate ? `Started: ${fin.startDate}` : null,
                  fin.termMonths ? `Term: ${fin.termMonths} mos` : null,
                  fin.contactNumber ? `Tel: ${fin.contactNumber}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          ))}

          {prov.writeOffItems.map((wo, idx) => (
            <div
              key={`wo-${idx}`}
              className="rounded-xl border border-rose-200 bg-white p-3.5 text-xs text-slate-800"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-extrabold text-rose-800">
                  Insurance Total Loss{wo.category ? ` (Category ${wo.category})` : ''}
                </span>
                {wo.dateOfLoss && (
                  <span className="font-mono text-[11px] font-semibold text-slate-500">
                    Loss Date: {wo.dateOfLoss}
                  </span>
                )}
              </div>
              <p className="mt-1 text-slate-600">
                {[
                  wo.categoryDesc,
                  wo.causeOfDamage ? `Cause: ${wo.causeOfDamage}` : null,
                  wo.damageLocations.length > 0
                    ? `Damage: ${wo.damageLocations.join(', ')}`
                    : null,
                  wo.insurerName ? `Insurer: ${wo.insurerName}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          ))}

          {prov.highRiskItems.map((hr, idx) => (
            <div
              key={`hr-${idx}`}
              className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950"
            >
              <div className="font-extrabold">
                High-Risk Marker: {hr.highRiskType ?? 'At Risk'} — {hr.companyName ?? 'Third Party'}
              </div>
              {hr.extraInfo && <p className="mt-0.5 text-amber-900">{hr.extraInfo}</p>}
            </div>
          ))}

          {/* VIN, Spec & Freshness Timestamp Strip from Experian */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5 text-[11px] text-slate-600">
            <div className="flex flex-wrap items-center gap-2">
              {prov.vin && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 font-mono font-bold text-slate-800">
                  <FileCheck2 className="h-3 w-3 text-slate-500" />
                  VIN: {prov.vin}
                </span>
              )}
              {prov.transmission && (
                <span className="rounded-lg bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                  {prov.transmission}
                </span>
              )}
              {prov.seats && (
                <span className="rounded-lg bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                  {prov.seats} seats
                </span>
              )}
            </div>
            {checkedTimeLabel && (
              <span className="text-[10px] font-medium text-slate-400">
                Checked {checkedTimeLabel}
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 rounded-2xl border border-blue-200/80 bg-blue-50/50 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs text-slate-700">
            <div className="font-bold text-slate-900">
              Confirm vehicle above, then run Official Provenance &amp; Salvage Check
            </div>
            <p className="mt-0.5 text-[11px] text-slate-600">
              Runs live Experian Finance, Stolen (PNC), MIAFTR Write-Off, SalvageGuide &amp; Auto
              Trader Valuation ({isVehicleUnlocked ? 'Already unlocked — 0 credits' : 'uses 1 report credit'}).
            </p>
          </div>
          <button
            type="button"
            onClick={() => onRunPaidCheck(item.id)}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white shadow-xs hover:bg-blue-700"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>{isVehicleUnlocked ? 'Load Official Check' : 'Run Official Check'}</span>
          </button>
        </div>
      )}
    </section>
  );
};
