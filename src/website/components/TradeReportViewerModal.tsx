import type { FC } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { UkPlateBadge } from '../../components/UkPlateBadge';

export interface DealerReportDetail {
  id: string;
  vrm: string;
  normalised_vrm: string;
  make: string | null;
  model: string | null;
  year_of_manufacture: number | null;
  status: string;
  created_at: string;
  completed_at?: string | null;
  provider_errors?: Array<{ source: string; message: string }> | null;
  report_snapshot?: Record<string, unknown> | null;
}

interface Props {
  open: boolean;
  loading: boolean;
  error: string | null;
  report: DealerReportDetail | null;
  onClose: () => void;
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asArr(v: unknown): Array<Record<string, unknown>> {
  return Array.isArray(v)
    ? v.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    : [];
}

function fmtMoney(v: unknown): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return `£${Math.round(v).toLocaleString('en-GB')}`;
}

const SourceTag: FC<{ kind: 'verified' | 'ai' }> = ({ kind }) =>
  kind === 'verified' ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 ring-1 ring-emerald-200">
      <ShieldCheck className="h-3 w-3" />
      Verified supplier record
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF4FF] px-2.5 py-0.5 text-[11px] font-bold text-[#0057FF] ring-1 ring-blue-200">
      <Sparkles className="h-3 w-3" />
      AI analysis / estimate
    </span>
  );

const CheckPill: FC<{
  label: string;
  count: number | null;
  available: boolean;
  sandbox?: boolean;
}> = ({ label, count, available, sandbox }) => {
  if (sandbox) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5">
        <p className="text-[11px] font-semibold text-amber-900">{label}</p>
        <p className="mt-0.5 text-xs font-bold text-amber-800">Sandbox — not live</p>
      </div>
    );
  }
  if (!available || count === null) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5">
        <p className="text-[11px] font-semibold text-amber-900">{label}</p>
        <p className="mt-0.5 text-xs font-bold text-amber-800">Unavailable / not checked</p>
      </div>
    );
  }
  if (count === 0) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5">
        <p className="text-[11px] font-semibold text-emerald-900">{label}</p>
        <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-bold text-emerald-800">
          <CheckCircle2 className="h-3.5 w-3.5" /> None recorded
        </p>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5">
      <p className="text-[11px] font-semibold text-rose-900">{label}</p>
      <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-bold text-rose-800">
        <AlertTriangle className="h-3.5 w-3.5" /> {count} record{count === 1 ? '' : 's'} found
      </p>
    </div>
  );
};

export const TradeReportViewerModal: FC<Props> = ({ open, loading, error, report, onClose }) => {
  if (!open) return null;

  const snap = asObj(report?.report_snapshot);
  const vehicleData = asObj(snap?.vehicleData);
  const dvla = asObj(vehicleData?.dvla);
  const dvsa = asObj(vehicleData?.dvsa);
  const provenance = asObj(snap?.provenance);
  const provenanceMeta = asObj(snap?.provenanceMeta);
  const valuation = asObj(snap?.valuation);
  const salvage = asObj(snap?.salvage);
  const osint = asObj(snap?.osint);
  const aiGuide = asObj(snap?.aiBuyingGuide);
  const quickChecks = Array.isArray(snap?.quickTop3Checks)
    ? (snap.quickTop3Checks as unknown[]).filter((s): s is string => typeof s === 'string')
    : [];
  const sandboxNotices = Array.isArray(snap?.sandboxNotices)
    ? (snap.sandboxNotices as unknown[]).filter((s): s is string => typeof s === 'string')
    : [];
  const providerErrors = Array.isArray(report?.provider_errors) ? report.provider_errors : [];
  const sandboxBlocked = Boolean(provenanceMeta?.sandboxBlockedRealPlate);
  const provSandbox = Boolean(provenanceMeta?.sandboxMode);

  const financeItems = asArr(provenance?.financeItems);
  const stolenItems = asArr(provenance?.stolenItems);
  const writeOffItems = asArr(provenance?.writeOffItems);
  const highRiskItems = asArr(provenance?.highRiskItems);
  const salvageRecords = asArr(salvage?.records);
  const adverts = asArr(osint?.adverts);

  const mileageUsed = typeof snap?.mileageUsed === 'number' ? snap.mileageUsed : null;
  const mileageAssumed = Boolean(snap?.mileageAssumed);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Trade vehicle report"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            {report && <UkPlateBadge vrm={report.vrm} size="sm" />}
            <div>
              <h2 className="font-display text-base font-extrabold text-slate-950 sm:text-lg">
                {report
                  ? [report.year_of_manufacture, report.make, report.model]
                      .filter(Boolean)
                      .join(' ') || report.vrm
                  : 'Loading trade report…'}
              </h2>
              {report && (
                <p className="text-xs text-slate-500">
                  Generated {new Date(report.completed_at || report.created_at).toLocaleString('en-GB')}{' '}
                  · Status: <span className="font-semibold capitalize">{report.status}</span>
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-950"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-600">
              <Loader2 className="h-5 w-5 animate-spin text-[#0057FF]" />
              <span>Loading saved report snapshot…</span>
            </div>
          )}

          {!loading && error && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
              {error}
            </div>
          )}

          {!loading && !error && report && (
            <>
              {(providerErrors.length > 0 || sandboxNotices.length > 0) && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
                  <p className="inline-flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="h-4 w-4 text-amber-700" />
                    Incomplete / sandbox disclosure — do not treat unavailable checks as clear
                  </p>
                  <ul className="mt-2 list-disc space-y-1 pl-5">
                    {sandboxNotices.map((n, i) => (
                      <li key={`sb-${i}`}>{n}</li>
                    ))}
                    {providerErrors.map((e, i) => (
                      <li key={`err-${i}`}>
                        <span className="font-semibold">{e.source}:</span> {e.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 1. Provenance (Experian AutoCheck) */}
              <section className="rounded-2xl border border-slate-200 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-slate-950">
                    Provenance (Experian AutoCheck)
                  </h3>
                  <SourceTag kind="verified" />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <CheckPill
                    label="Outstanding finance"
                    available={Boolean(provenance) && !sandboxBlocked}
                    sandbox={provSandbox && sandboxBlocked}
                    count={provenance ? financeItems.length : null}
                  />
                  <CheckPill
                    label="Stolen marker"
                    available={Boolean(provenance) && !sandboxBlocked}
                    sandbox={provSandbox && sandboxBlocked}
                    count={provenance ? stolenItems.length : null}
                  />
                  <CheckPill
                    label="Insurance write-off"
                    available={Boolean(provenance) && !sandboxBlocked}
                    sandbox={provSandbox && sandboxBlocked}
                    count={provenance ? writeOffItems.length : null}
                  />
                  <CheckPill
                    label="High-risk / security"
                    available={Boolean(provenance) && !sandboxBlocked}
                    sandbox={provSandbox && sandboxBlocked}
                    count={provenance ? highRiskItems.length : null}
                  />
                </div>
              </section>

              {/* 2. Valuation (Brego) */}
              <section className="rounded-2xl border border-slate-200 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-slate-950">
                    Valuation ({typeof valuation?.provider === 'string' ? valuation.provider : 'Brego'})
                  </h3>
                  <SourceTag kind="verified" />
                </div>
                {valuation ? (
                  <>
                    <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      {[
                        ['Trade', valuation.tradeValuation],
                        ['Part-exchange', valuation.partExchangeValuation],
                        ['Private', valuation.privateValuation],
                        ['Retail', valuation.retailValuation],
                      ].map(([label, val]) => (
                        <div key={String(label)} className="rounded-xl bg-[#F4F7FC] px-3 py-2.5">
                          <p className="text-[11px] font-semibold text-slate-500">{String(label)}</p>
                          <p className="mt-0.5 text-base font-extrabold text-slate-950">
                            {fmtMoney(val)}
                          </p>
                        </div>
                      ))}
                    </div>
                    <p className="mt-2 text-[11px] text-slate-500">
                      Based on{' '}
                      <strong>
                        {typeof valuation.mileageUsed === 'number'
                          ? `${valuation.mileageUsed.toLocaleString('en-GB')} miles`
                          : 'unknown mileage'}
                      </strong>
                      {valuation.mileageAssumed ? ' (assumed fallback — no MOT mileage found)' : ' (latest MOT)'}.
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-xs text-amber-800">
                    Valuation unavailable for this lookup (see disclosure above).
                  </p>
                )}
              </section>

              {/* 3. SalvageGuide */}
              <section className="rounded-2xl border border-slate-200 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-slate-950">
                    Salvage auction history (SalvageGuide)
                  </h3>
                  <SourceTag kind="verified" />
                </div>
                {salvage ? (
                  salvage.sandboxMode ? (
                    <p className="mt-2 text-xs text-amber-800">
                      Sandbox response — live SalvageGuide auction records are not returned for real plates.
                    </p>
                  ) : salvageRecords.length === 0 ? (
                    <p className="mt-2 text-xs font-semibold text-emerald-800">
                      No salvage auction lots recorded by SalvageGuide.
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-2 text-xs">
                      {salvageRecords.map((rec, idx) => (
                        <li key={idx} className="rounded-xl border border-rose-200 bg-rose-50 p-3">
                          <p className="font-bold text-rose-950">
                            {String(rec.primaryDamage || rec.lotDescription || 'Salvage lot')}
                          </p>
                          <p className="mt-0.5 text-rose-900">
                            {[rec.lotDate, rec.location].filter(Boolean).map(String).join(' · ')}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )
                ) : (
                  <p className="mt-2 text-xs text-amber-800">
                    SalvageGuide check unavailable (not confirmed clear).
                  </p>
                )}
              </section>

              {/* 4. Vehicle identity (DVLA / DVSA) */}
              <section className="rounded-2xl border border-slate-200 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-slate-950">
                    Vehicle specification (DVLA / DVSA)
                  </h3>
                  <SourceTag kind="verified" />
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  {[
                    ['Fuel', dvla?.fuelType ?? dvsa?.fuelType],
                    ['Colour', dvla?.colour ?? dvsa?.primaryColour],
                    ['Engine (cc)', dvla?.engineCapacity],
                    ['CO₂ (g/km)', dvla?.co2Emissions],
                    ['Tax status', dvla?.taxStatus],
                    ['MOT status', dvla?.motStatus],
                    ['MOT expiry', dvla?.motExpiryDate],
                    [
                      'Mileage basis',
                      mileageUsed !== null
                        ? `${mileageUsed.toLocaleString('en-GB')} mi${mileageAssumed ? ' (est.)' : ''}`
                        : null,
                    ],
                  ].map(([k, v]) => (
                    <div key={String(k)}>
                      <dt className="font-semibold text-slate-500">{String(k)}</dt>
                      <dd className="mt-0.5 font-bold text-slate-900">{v ? String(v) : '—'}</dd>
                    </div>
                  ))}
                </dl>
              </section>

              {/* 5. AI Quick Checks & Buying Guide */}
              <section className="rounded-2xl border border-blue-200/80 bg-[#F4F7FC] p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-slate-950">
                    AI inspection guidance &amp; buying notes
                  </h3>
                  <SourceTag kind="ai" />
                </div>
                {quickChecks.length > 0 ? (
                  <ul className="mt-3 list-disc space-y-1.5 pl-5 text-xs text-slate-800">
                    {quickChecks.map((tip, i) => (
                      <li key={i}>{tip}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-slate-600">No AI quick checks recorded.</p>
                )}
                {typeof aiGuide?.verdictSummary === 'string' && (
                  <p className="mt-3 rounded-xl bg-white p-3 text-xs leading-relaxed text-slate-800">
                    {aiGuide.verdictSummary}
                  </p>
                )}
                <p className="mt-2 text-[11px] text-slate-500">
                  AI notes are advisory only and never alter verified supplier records above.
                </p>
              </section>

              {/* 6. Web OSINT / Past Adverts */}
              {osint && (
                <section className="rounded-2xl border border-slate-200 p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-slate-950">
                      Indexed web adverts &amp; sightings
                    </h3>
                    <SourceTag kind="ai" />
                  </div>
                  {typeof osint.executiveSummary === 'string' && (
                    <p className="mt-2 text-xs leading-relaxed text-slate-700">
                      {osint.executiveSummary}
                    </p>
                  )}
                  {adverts.length > 0 ? (
                    <ul className="mt-3 space-y-2 text-xs">
                      {adverts.slice(0, 6).map((ad, i) => (
                        <li
                          key={i}
                          className="flex items-start justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 p-2.5"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-bold text-slate-900">
                              {String(ad.title || ad.domain || 'Web listing')}
                            </p>
                            {typeof ad.snippet === 'string' && (
                              <p className="mt-0.5 line-clamp-2 text-slate-600">{ad.snippet}</p>
                            )}
                          </div>
                          {typeof ad.url === 'string' && (
                            <a
                              href={ad.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 font-semibold text-[#0057FF] hover:bg-[#EEF4FF]"
                            >
                              Open <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">
                      No indexed public adverts returned for this registration.
                    </p>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
