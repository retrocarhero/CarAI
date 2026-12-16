import { useEffect, useMemo, useState, type FC } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  FileSearch,
  ImagePlus,
  Loader2,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { ApiMode, ScanBatchItem } from '../types/plateIntel';
import { captureSinglePhoto, pickGalleryImages } from '../lib/mediaInput';
import {
  loadViewingState,
  runAdvertCrossCheck,
  runViewingPhotoDiagnosis,
  saveViewingState,
  type AdvertCrossCheckResult,
  type ChecklistItemStatus,
  type PhotoDiagnoseResult,
} from '../lib/viewingCopilot';

interface ViewingCopilotCardProps {
  item: ScanBatchItem;
  apiMode: ApiMode;
}

interface InteractiveCheckItem {
  id: string;
  group: string;
  text: string;
}

function buildChecklistForVehicle(item: ScanBatchItem): InteractiveCheckItem[] {
  const guide = item.osintData?.premium_full_guide?.physical_inspection_checklist;
  if (guide) {
    const list: InteractiveCheckItem[] = [];
    const groups: Array<[string, string[]]> = [
      ['Cold Start & Engine', guide.cold_start_and_engine ?? []],
      ['Test Drive & Gearbox', guide.test_drive_and_gearbox ?? []],
      ['Bodywork & Underside', guide.bodywork_and_underside ?? []],
      ['Paperwork & Electronics', guide.paperwork_and_electronics ?? []],
    ];
    groups.forEach(([group, texts]) => {
      texts.forEach((text, idx) => {
        list.push({ id: `${group}-${idx}`, group, text });
      });
    });
    if (list.length > 0) return list;
  }

  const fuel = (item.vehicleData?.dvla?.fuelType ?? '').toUpperCase();
  const isDiesel = fuel.includes('DIESEL');

  return [
    {
      id: 'cold-1',
      group: 'Cold Start & Engine',
      text: 'Ensure bonnet is stone-cold before starting; listen for timing chain rattle or irregular idle.',
    },
    {
      id: 'cold-2',
      group: 'Cold Start & Engine',
      text: isDiesel
        ? 'Check exhaust for blue/black smoke under load and confirm DPF/EGR warning lights clear cleanly.'
        : 'Inspect oil filler cap for mayo/emulsion and check coolant expansion tank for oil contamination.',
    },
    {
      id: 'drive-1',
      group: 'Test Drive & Gearbox',
      text: 'Test clutch bite point / auto upshifts & downshifts smoothly from cold; listen for DMF chatter.',
    },
    {
      id: 'drive-2',
      group: 'Test Drive & Gearbox',
      text: 'Brake firmly on a straight road — verify no steering wheel shudder, pulling, or suspension knocks.',
    },
    {
      id: 'body-1',
      group: 'Bodywork & Underside',
      text: 'Check panel gaps, overspray on rubbers, rear arches, sills, and subframe mounts for rust or filler.',
    },
    {
      id: 'body-2',
      group: 'Bodywork & Underside',
      text: 'Inspect all 4 tyre DOT manufacture dates, even tread wear, and spare wheel / locking wheel nut key.',
    },
    {
      id: 'docs-1',
      group: 'Paperwork & Electronics',
      text: 'Verify physical V5C VIN matches windscreen/chassis plate and seller address matches ID.',
    },
    {
      id: 'docs-2',
      group: 'Paperwork & Electronics',
      text: 'Test air-con ice cold, infotainment, parking sensors, electric windows, and both remote keys.',
    },
  ];
}

export const ViewingCopilotCard: FC<ViewingCopilotCardProps> = ({ item, apiMode }) => {
  const vrmKey = item.candidate.normalised;
  const checklistItems = useMemo(() => buildChecklistForVehicle(item), [item]);

  const [statuses, setStatuses] = useState<Record<string, ChecklistItemStatus>>({});
  const [notes, setNotes] = useState('');

  // Advert Cross-Check state
  const [advertUrl, setAdvertUrl] = useState('');
  const [advertText, setAdvertText] = useState('');
  const [advertLoading, setAdvertLoading] = useState(false);
  const [advertError, setAdvertError] = useState<string | null>(null);
  const [advertResult, setAdvertResult] = useState<AdvertCrossCheckResult | null>(null);

  // Viewing Photo AI Diagnosis state
  const [photoNote, setPhotoNote] = useState('');
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoResult, setPhotoResult] = useState<PhotoDiagnoseResult | null>(null);

  useEffect(() => {
    const saved = loadViewingState(vrmKey);
    setStatuses(saved.statuses);
    setNotes(saved.notes);
    setAdvertResult(null);
    setAdvertError(null);
    setPhotoResult(null);
    setPhotoError(null);
    setPhotoPreviewUrl(null);
  }, [vrmKey]);

  const cycleStatus = (id: string) => {
    setStatuses((prev) => {
      const current = prev[id] ?? 'unchecked';
      const next: ChecklistItemStatus =
        current === 'unchecked' ? 'pass' : current === 'pass' ? 'issue' : 'unchecked';
      const updated = { ...prev, [id]: next };
      saveViewingState(vrmKey, { statuses: updated, notes, updatedAt: new Date().toISOString() });
      return updated;
    });
  };

  const handleNotesChange = (val: string) => {
    setNotes(val);
    saveViewingState(vrmKey, { statuses, notes: val, updatedAt: new Date().toISOString() });
  };

  const passCount = checklistItems.filter((c) => statuses[c.id] === 'pass').length;
  const issueCount = checklistItems.filter((c) => statuses[c.id] === 'issue').length;

  const handleRunAdvertCheck = async () => {
    if (!advertText.trim()) {
      setAdvertError('Paste the Auto Trader, Facebook Marketplace, or dealer listing description first.');
      return;
    }
    setAdvertLoading(true);
    setAdvertError(null);
    try {
      const res = await runAdvertCrossCheck({
        item,
        advertText,
        advertUrl: advertUrl.trim() || undefined,
        mode: apiMode,
      });
      setAdvertResult(res);
    } catch (err) {
      setAdvertError(err instanceof Error ? err.message : 'Advert cross-check failed.');
    } finally {
      setAdvertLoading(false);
    }
  };

  const handleDiagnosePhoto = async (source: 'camera' | 'gallery') => {
    setPhotoError(null);
    try {
      const picked =
        source === 'camera'
          ? await captureSinglePhoto()
          : (await pickGalleryImages())[0] ?? null;
      if (!picked) return;

      setPhotoPreviewUrl(picked.dataUrl);
      setPhotoLoading(true);
      const res = await runViewingPhotoDiagnosis({
        item,
        imageBase64: picked.base64,
        mimeType: picked.mimeType,
        userNote: photoNote.trim() || undefined,
        mode: apiMode,
      });
      setPhotoResult(res);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Could not diagnose photo.');
    } finally {
      setPhotoLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. Interactive On-Site Viewing Checklist */}
      <section className="cv-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <ClipboardCheck className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                On-Site Viewing Checklist
              </h2>
              <p className="text-[11px] text-slate-500">
                Tap each check: Pass (green) → Issue Found (red) → Reset. Auto-saved on device.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] font-bold">
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-emerald-700 ring-1 ring-emerald-200">
              {passCount} Pass
            </span>
            {issueCount > 0 && (
              <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-rose-700 ring-1 ring-rose-200">
                {issueCount} Issue{issueCount === 1 ? '' : 's'}
              </span>
            )}
          </div>
        </div>

        <div className="space-y-2">
          {checklistItems.map((check) => {
            const st = statuses[check.id] ?? 'unchecked';
            return (
              <button
                key={check.id}
                type="button"
                onClick={() => cycleStatus(check.id)}
                className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                  st === 'pass'
                    ? 'border-emerald-200 bg-emerald-50/60'
                    : st === 'issue'
                      ? 'border-rose-200 bg-rose-50/70'
                      : 'border-slate-200/80 bg-slate-50/60 hover:bg-white'
                }`}
              >
                <span className="mt-0.5 shrink-0">
                  {st === 'pass' ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  ) : st === 'issue' ? (
                    <XCircle className="h-5 w-5 text-rose-600" />
                  ) : (
                    <span className="block h-5 w-5 rounded-full border-2 border-slate-300 bg-white" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {check.group}
                  </div>
                  <p
                    className={`mt-0.5 text-xs leading-relaxed ${
                      st === 'pass'
                        ? 'text-emerald-950'
                        : st === 'issue'
                          ? 'font-semibold text-rose-950'
                          : 'text-slate-800'
                    }`}
                  >
                    {check.text}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        <div>
          <label
            htmlFor={`viewing-notes-${vrmKey}`}
            className="block text-[11px] font-bold uppercase tracking-wide text-slate-500"
          >
            Personal Viewing Notes ({item.candidate.formatted})
          </label>
          <textarea
            id={`viewing-notes-${vrmKey}`}
            rows={2}
            value={notes}
            onChange={(e) => handleNotesChange(e.target.value)}
            placeholder="Record scratches, service book gaps, seller promises, or agreed fixes…"
            className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
          />
        </div>
      </section>

      {/* 2. Advert Cross-Check (Catch Seller Contradictions) */}
      <section className="cv-card rounded-2xl p-5 space-y-3.5">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <FileSearch className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">
              Advert Cross-Check (Spot Seller Contradictions)
            </h2>
            <p className="text-[11px] text-slate-500">
              Paste an Auto Trader or Facebook Marketplace description to audit claims against DVLA,
              MOT &amp; V5C records.
            </p>
          </div>
        </div>

        <input
          type="url"
          value={advertUrl}
          onChange={(e) => setAdvertUrl(e.target.value)}
          placeholder="Optional advert link (e.g. https://www.autotrader.co.uk/...)"
          className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
        />

        <textarea
          rows={3}
          value={advertText}
          onChange={(e) => setAdvertText(e.target.value)}
          placeholder="Paste the seller's listing description here (e.g. '1 lady owner, full service history, HPI clear, immaculate MOT, 52k miles...')"
          className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
        />

        <button
          type="button"
          disabled={advertLoading}
          onClick={handleRunAdvertCheck}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
        >
          {advertLoading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Auditing seller claims against official records…</span>
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              <span>Cross-Check Advert vs Official Records</span>
            </>
          )}
        </button>

        {advertError && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{advertError}</span>
          </div>
        )}

        {advertResult && (
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-slate-900">
                Advert Trust Score
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-extrabold ${
                  advertResult.trustScore >= 80
                    ? 'bg-emerald-100 text-emerald-800'
                    : advertResult.trustScore >= 55
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-rose-100 text-rose-800'
                }`}
              >
                {advertResult.trustScore}/100
              </span>
            </div>
            <p className="text-xs font-medium text-slate-700">{advertResult.verdict}</p>

            {advertResult.contradictions.length > 0 && (
              <div className="space-y-2">
                {advertResult.contradictions.map((c, idx) => (
                  <div
                    key={idx}
                    className={`rounded-xl border p-3 text-xs ${
                      c.severity === 'High'
                        ? 'border-rose-200 bg-rose-50/70 text-rose-950'
                        : 'border-amber-200 bg-amber-50/70 text-amber-950'
                    }`}
                  >
                    <div className="font-bold">Claim: &ldquo;{c.sellerClaim}&rdquo;</div>
                    <div className="mt-1 text-slate-700">
                      <strong>Official Record:</strong> {c.officialRecord}
                    </div>
                    <div className="mt-1 font-medium text-slate-900">{c.buyerAdvice}</div>
                  </div>
                ))}
              </div>
            )}

            {advertResult.questionsToAskSeller.length > 0 && (
              <div className="rounded-xl border border-blue-200/80 bg-white p-3">
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-700">
                  Questions to Ask the Seller
                </div>
                <ul className="space-y-1 text-xs text-slate-700">
                  {advertResult.questionsToAskSeller.map((q, idx) => (
                    <li key={idx} className="flex items-start gap-1.5">
                      <span className="font-bold text-blue-600">{idx + 1}.</span>
                      <span>{q}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. Snap Viewing Photo AI Diagnosis (Dash Light, Tyre, Brakes, Paint) */}
      <section className="cv-card rounded-2xl p-5 space-y-3.5">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <Camera className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">
              Viewing Photo AI Diagnosis
            </h2>
            <p className="text-[11px] text-slate-500">
              Snap a dashboard warning light, tyre sidewall/DOT date, brake disc, or under-bonnet
              issue for an instant UK repair cost estimate.
            </p>
          </div>
        </div>

        <input
          type="text"
          value={photoNote}
          onChange={(e) => setPhotoNote(e.target.value)}
          placeholder="Optional note (e.g. 'Amber light stays on at idle' or 'Rear nearside tyre')"
          className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
        />

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={photoLoading}
            onClick={() => handleDiagnosePhoto('camera')}
            className="flex h-11 items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
          >
            <Camera className="h-4 w-4" />
            <span>Snap Issue</span>
          </button>
          <button
            type="button"
            disabled={photoLoading}
            onClick={() => handleDiagnosePhoto('gallery')}
            className="flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <ImagePlus className="h-4 w-4 text-slate-500" />
            <span>Upload Photo</span>
          </button>
        </div>

        {photoLoading && (
          <div className="flex items-center gap-2 rounded-xl bg-blue-50 px-3.5 py-3 text-xs font-medium text-blue-700">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Inspecting viewing photo with AI master technician…</span>
          </div>
        )}

        {photoError && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{photoError}</span>
          </div>
        )}

        {photoResult && (
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex items-start gap-3">
              {photoPreviewUrl && (
                <img
                  src={photoPreviewUrl}
                  alt="Diagnosed vehicle component"
                  className="h-16 w-20 shrink-0 rounded-xl border border-slate-200 object-cover"
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      photoResult.severity === 'High'
                        ? 'bg-rose-100 text-rose-700'
                        : photoResult.severity === 'Medium'
                          ? 'bg-amber-100 text-amber-800'
                          : photoResult.severity === 'OK'
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-blue-100 text-blue-700'
                    }`}
                  >
                    {photoResult.severity === 'OK' ? 'Looks OK' : `${photoResult.severity} Severity`}
                  </span>
                  <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[11px] font-extrabold text-slate-900 ring-1 ring-slate-200">
                    Est. {photoResult.estUkRepairCostGbp}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      photoResult.safeToDrive
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-rose-600 text-white'
                    }`}
                  >
                    {photoResult.safeToDrive ? 'Safe to Drive' : 'Do Not Drive'}
                  </span>
                </div>
                <h3 className="mt-1 text-xs font-extrabold text-slate-900 sm:text-sm">
                  {photoResult.subjectIdentified}
                </h3>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-slate-700">{photoResult.diagnosis}</p>
            <div className="rounded-xl border border-blue-200/70 bg-white px-3 py-2 text-xs font-semibold text-blue-900">
              Recommended action: {photoResult.recommendedAction}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
