import { useState, type FC } from 'react';
import {
  BadgePoundSterling,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Loader2,
  Lock,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type {
  FaultSeverity,
  PipelineStageStatus,
  PremiumFullBuyingGuide,
} from '../types/plateIntel';

interface BuyingGuideSectionProps {
  top3Checks: string[];
  fullGuide: PremiumFullBuyingGuide | null;
  guideCached?: boolean;
  osintStage: PipelineStageStatus;
  onUnlockFullGuide: () => void;
}

const FAULT_SEVERITY_STYLES: Record<FaultSeverity, string> = {
  High: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
  Medium: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  Low: 'bg-slate-100 text-slate-700 ring-1 ring-slate-200',
};

type ChecklistKey =
  | 'cold_start_and_engine'
  | 'test_drive_and_gearbox'
  | 'bodywork_and_underside'
  | 'paperwork_and_electronics';

const CHECKLIST_SECTIONS: Array<{ key: ChecklistKey; title: string }> = [
  { key: 'cold_start_and_engine', title: 'Cold Start & Engine' },
  { key: 'test_drive_and_gearbox', title: 'Test Drive & Gearbox' },
  { key: 'bodywork_and_underside', title: 'Bodywork & Underside' },
  { key: 'paperwork_and_electronics', title: 'Paperwork & Electronics' },
];

export const BuyingGuideSection: FC<BuyingGuideSectionProps> = ({
  top3Checks,
  fullGuide,
  guideCached,
  osintStage,
  onUnlockFullGuide,
}) => {
  const [openChecklist, setOpenChecklist] = useState<Record<ChecklistKey, boolean>>({
    cold_start_and_engine: true,
    test_drive_and_gearbox: false,
    bodywork_and_underside: false,
    paperwork_and_electronics: false,
  });

  const isLoading = osintStage === 'running' || osintStage === 'pending';

  const toggleSection = (key: ChecklistKey) => {
    setOpenChecklist((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const setAllChecklist = (open: boolean) => {
    setOpenChecklist({
      cold_start_and_engine: open,
      test_drive_and_gearbox: open,
      bodywork_and_underside: open,
      paperwork_and_electronics: open,
    });
  };

  return (
    <div className="space-y-4">
      {/* 1. Free Scan Card — "3 Main Things to Look For" */}
      <section className="cv-card rounded-2xl p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <Wrench className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                3 Main Things to Look For
              </h2>
              <p className="text-[11px] text-slate-500">
                Vehicle-specific master technician priorities
              </p>
            </div>
          </div>
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
            Free Check
          </span>
        </div>

        {isLoading && top3Checks.length === 0 ? (
          <div className="flex items-center gap-2 rounded-xl bg-blue-50/70 px-3.5 py-3 text-xs font-medium text-blue-700">
            <Loader2 className="h-4 w-4 animate-spin" />
            Analysing this exact engine, mileage &amp; MOT history…
          </div>
        ) : top3Checks.length > 0 ? (
          <ul className="space-y-2">
            {top3Checks.map((check, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2.5 rounded-xl border border-slate-100 bg-slate-50/90 px-3.5 py-2.5 text-xs leading-relaxed text-slate-800 sm:text-[13px]"
              >
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">
                  {idx + 1}
                </span>
                <span className="font-medium">{check}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-slate-500">
            No vehicle-specific checks generated for this lookup yet.
          </p>
        )}
      </section>

      {/* 2. Paid Full Pre-Purchase Guide OR Locked Teaser Card */}
      {fullGuide ? (
        <section className="cv-card space-y-5 rounded-2xl p-5">
          {/* Header & Verdict */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-slate-900">
                  Full Pre-Purchase Inspection &amp; Repair Cost Guide
                </h2>
                <p className="text-[11px] text-slate-500">
                  UK independent garage estimates &amp; trader appraisal
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[10px] font-bold text-blue-700 ring-1 ring-blue-200">
                Pro Unlocked
              </span>
              {guideCached && (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-semibold text-slate-600">
                  Cached
                </span>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-blue-200/80 bg-blue-50/60 p-4">
            <p className="text-sm font-bold text-slate-900">{fullGuide.verdict_headline}</p>
            <p className="mt-2 text-xs leading-relaxed text-slate-700">
              <strong className="text-slate-900">Mileage &amp; Service:</strong>{' '}
              {fullGuide.mileage_and_service_status}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
              <strong className="text-slate-900">MOT Pattern:</strong>{' '}
              {fullGuide.mot_pattern_analysis}
            </p>
          </div>

          {/* Known Model Faults with Severity Badges + GBP Repair Cost Ranges */}
          {fullGuide.known_model_faults.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Known Model Faults &amp; UK Garage Repair Costs
              </h3>
              <div className="space-y-2">
                {fullGuide.known_model_faults.map((fault, idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl border border-slate-200/80 bg-slate-50/50 p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 sm:text-sm">
                        {fault.component}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                            FAULT_SEVERITY_STYLES[fault.severity]
                          }`}
                        >
                          {fault.severity} Risk
                        </span>
                        <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-xs font-extrabold text-slate-900 ring-1 ring-slate-200">
                          {fault.est_uk_repair_cost_gbp}
                        </span>
                      </div>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                      {fault.symptom_to_check}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Collapsible Physical Inspection Checklist */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <ClipboardCheck className="h-4 w-4 text-blue-600" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Physical Inspection Checklist
                </h3>
              </div>
              <div className="flex items-center gap-2 text-xs font-semibold text-blue-600">
                <button type="button" onClick={() => setAllChecklist(true)}>
                  Expand all
                </button>
                <span className="text-slate-300">·</span>
                <button type="button" onClick={() => setAllChecklist(false)}>
                  Collapse
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {CHECKLIST_SECTIONS.map(({ key, title }) => {
                const items = fullGuide.physical_inspection_checklist[key] ?? [];
                const isOpen = openChecklist[key];
                return (
                  <div
                    key={key}
                    className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSection(key)}
                      className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-slate-50"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">{title}</span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                          {items.length} checks
                        </span>
                      </div>
                      {isOpen ? (
                        <ChevronUp className="h-4 w-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-slate-400" />
                      )}
                    </button>

                    {isOpen && (
                      <div className="border-t border-slate-100 bg-slate-50/50 px-4 py-3">
                        <ul className="space-y-2 text-xs leading-relaxed text-slate-700">
                          {items.map((point, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-600" />
                              <span>{point}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Highlighted Negotiation Leverage Box */}
          {fullGuide.negotiation_leverage.length > 0 && (
            <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-teal-50/70 p-4">
              <div className="mb-2.5 flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-600 text-white">
                  <BadgePoundSterling className="h-4 w-4" />
                </div>
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-emerald-900">
                  Negotiation Leverage — Knock Money Off the Asking Price
                </h3>
              </div>
              <ul className="space-y-2 text-xs leading-relaxed text-emerald-950">
                {fullGuide.negotiation_leverage.map((tip, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span className="font-medium">{tip}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ) : (
        /* Locked Teaser Card for Free Users */
        <section className="cv-card relative overflow-hidden rounded-2xl p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <Lock className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-slate-900">
                  Full Pre-Purchase Inspection &amp; Repair Cost Guide
                </h2>
                <p className="text-[11px] text-slate-500">
                  Model-specific faults, £ UK repair bills, 4-stage inspection &amp; haggling ammo
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">
              Pro Report
            </span>
          </div>

          {/* Blurred Preview Rows */}
          <div
            aria-hidden="true"
            className="pointer-events-none select-none space-y-3 blur-[4px] opacity-75"
          >
            {/* Blurred Known Model Faults */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Known Model Faults &amp; UK Garage Costs
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-xs">
                  <span className="font-bold text-slate-800">
                    Timing Chain / Wet-Belt Tensioner Assembly
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                      High Risk
                    </span>
                    <span className="font-mono font-bold text-slate-900">£950 – £1,650</span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-xs">
                  <span className="font-bold text-slate-800">
                    Dual-Mass Flywheel &amp; EGR Cooler Valve
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                      Medium Risk
                    </span>
                    <span className="font-mono font-bold text-slate-900">£680 – £1,200</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Blurred Physical Inspection Checklist */}
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="font-bold text-slate-800">Physical Inspection Checklist</div>
                <p className="mt-1 text-slate-600">
                  Cold start rattle check, gearbox lockup test, rear subframe &amp; sill seam rust check…
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs">
                <div className="font-bold text-emerald-900">Negotiation Leverage</div>
                <p className="mt-1 text-emerald-800">
                  Deduct £550–£900 for overdue service interval and recorded MOT advisories…
                </p>
              </div>
            </div>
          </div>

          {/* Crisp Unlock Overlay CTA */}
          <div className="mt-4 flex flex-col items-stretch justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/80 p-4 sm:flex-row sm:items-center">
            <div className="space-y-0.5">
              <div className="text-xs font-extrabold text-slate-900">
                Unlock the full technician appraisal for this vehicle
              </div>
              <p className="text-[11px] text-slate-600">
                Included with <strong>Buyer Pass</strong> (single-buyer pack) or{' '}
                <strong>Trade Pro</strong> (unlimited forecourt scans).
              </p>
            </div>
            <button
              type="button"
              disabled={isLoading}
              onClick={onUnlockFullGuide}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white shadow-sm shadow-blue-600/20 transition-colors hover:bg-blue-700 disabled:opacity-50"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Unlock with Buyer Pass or Trade Pro</span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
