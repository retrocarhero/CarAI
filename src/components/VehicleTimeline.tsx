import { useMemo, useState, type FC } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  Car,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck2,
  Gavel,
  Landmark,
  Palette,
  RefreshCw,
  ShieldAlert,
  Tag,
  Wrench,
} from 'lucide-react';
import type { ScanBatchItem } from '../types/plateIntel';

type TimelineCategory = 'all' | 'mot' | 'sales' | 'provenance' | 'salvage';

export interface TimelineEvent {
  id: string;
  dateIso: string; // YYYY-MM-DD for sorting
  displayDate: string;
  category: Exclude<TimelineCategory, 'all'>;
  severity: 'critical' | 'warning' | 'positive' | 'neutral';
  title: string;
  subtitle?: string;
  detail?: string;
  badge?: string;
  price?: string;
  mileage?: string;
  url?: string;
  thumbnailUrl?: string;
  icon:
    | 'car'
    | 'mot_pass'
    | 'mot_fail'
    | 'v5c'
    | 'advert'
    | 'salvage'
    | 'finance'
    | 'stolen'
    | 'writeoff'
    | 'plate'
    | 'colour';
}

function normaliseDateForSort(raw?: string | null): { iso: string; display: string } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // YYYY-MM-DD or ISO timestamp
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (isoMatch) {
    const y = isoMatch[1]!;
    const m = isoMatch[2]!;
    const d = isoMatch[3] ?? '01';
    const iso = `${y}-${m}-${d}`;
    const display = isoMatch[3] ? `${d}/${m}/${y}` : `${m}/${y}`;
    return { iso, display };
  }

  // DD/MM/YYYY or DD.MM.YYYY
  const ukMatch = trimmed.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (ukMatch) {
    const d = ukMatch[1]!.padStart(2, '0');
    const m = ukMatch[2]!.padStart(2, '0');
    const y = ukMatch[3]!;
    return { iso: `${y}-${m}-${d}`, display: `${d}/${m}/${y}` };
  }

  // Fallback JS Date parse (e.g. "14 Mar 2024")
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    const dt = new Date(parsed);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    if (y >= 1950 && y <= 2035) {
      return { iso: `${y}-${m}-${d}`, display: `${d}/${m}/${y}` };
    }
  }

  return null;
}

export function buildVehicleTimelineEvents(item: ScanBatchItem): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  const dvla = item.vehicleData?.dvla ?? null;
  const dvsa = item.vehicleData?.dvsa ?? null;
  const prov = item.provenanceData?.provenance ?? null;
  const salvageRecords = item.salvageData?.records ?? [];
  const adverts = item.osintData?.adverts ?? [];
  const sightings = item.osintData?.sightings ?? [];

  // 1. First Registration
  const firstRegRaw =
    prov?.registrationDate ?? dvsa?.firstUsedDate ?? dvla?.monthOfFirstRegistration;
  const firstRegDate = normaliseDateForSort(firstRegRaw);
  if (firstRegDate) {
    events.push({
      id: 'first-reg',
      dateIso: firstRegDate.iso,
      displayDate: firstRegDate.display,
      category: 'provenance',
      severity: 'neutral',
      title: 'First UK Registration',
      subtitle: [
        dvla?.yearOfManufacture ?? prov?.manufacturedYear,
        dvla?.make ?? dvsa?.make ?? prov?.manufacturer,
        dvsa?.model ?? prov?.model,
      ]
        .filter(Boolean)
        .join(' '),
      detail: [
        dvla?.colour ?? prov?.originalColour ?? dvsa?.primaryColour,
        dvla?.fuelType ?? dvsa?.fuelType,
        dvla?.engineCapacity ? `${dvla.engineCapacity.toLocaleString()} cc` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      badge: 'DVLA Origin',
      icon: 'car',
    });
  }

  // 2. DVSA MOT Tests (calculate mileage delta vs chronologically prior test)
  const motTests = [...(dvsa?.motTests ?? [])].sort((a, b) =>
    a.completedDate.localeCompare(b.completedDate),
  );
  let prevMiles: number | null = null;

  motTests.forEach((test, idx) => {
    const parsed = normaliseDateForSort(test.completedDate);
    if (!parsed) return;

    const passed = test.testResult === 'PASSED';
    const advisories = test.defects.filter((d) => d.type === 'ADVISORY' || d.type === 'MINOR');
    const failures = test.defects.filter((d) => d.type === 'MAJOR' || d.type === 'DANGEROUS');

    let mileageLabel: string | undefined;
    let deltaText = '';
    let mileageDrop = false;

    if (typeof test.odometerValue === 'number') {
      mileageLabel = `${test.odometerValue.toLocaleString()} ${test.odometerUnit ?? 'mi'}`;
      if (prevMiles !== null) {
        const diff = test.odometerValue - prevMiles;
        if (diff < -50) {
          mileageDrop = true;
          deltaText = `Mileage dropped ${Math.abs(diff).toLocaleString()} mi since previous MOT`;
        } else if (diff >= 0) {
          deltaText = `+${diff.toLocaleString()} mi since previous MOT`;
        }
      }
      prevMiles = test.odometerValue;
    }

    const defectSummaryParts: string[] = [];
    if (failures.length > 0) {
      defectSummaryParts.push(`${failures.length} failure${failures.length === 1 ? '' : 's'}`);
    }
    if (advisories.length > 0) {
      defectSummaryParts.push(`${advisories.length} advisor${advisories.length === 1 ? 'y' : 'ies'}`);
    }
    if (defectSummaryParts.length === 0 && passed) {
      defectSummaryParts.push('Clean pass — no advisories');
    }

    const topDefectText =
      failures[0]?.text ?? advisories[0]?.text ?? undefined;

    events.push({
      id: `mot-${test.motTestNumber ?? idx}`,
      dateIso: parsed.iso,
      displayDate: parsed.display,
      category: 'mot',
      severity: mileageDrop
        ? 'critical'
        : !passed
          ? 'warning'
          : advisories.length > 0
            ? 'neutral'
            : 'positive',
      title: mileageDrop
        ? 'MOT Test — Mileage Discrepancy Detected'
        : passed
          ? 'MOT Passed'
          : 'MOT Failed',
      subtitle: [defectSummaryParts.join(' · '), deltaText].filter(Boolean).join(' · '),
      detail: topDefectText,
      badge: passed ? 'PASS' : 'FAIL',
      mileage: mileageLabel,
      icon: passed && !mileageDrop ? 'mot_pass' : 'mot_fail',
    });
  });

  // 3. V5C Issue / Keeper Changes (DVLA + Experian AutoCheck)
  const seenV5cDates = new Set<string>();
  const addV5cEvent = (rawDate: string, label: string, detail?: string) => {
    const parsed = normaliseDateForSort(rawDate);
    if (!parsed || seenV5cDates.has(parsed.iso)) return;
    seenV5cDates.add(parsed.iso);
    events.push({
      id: `v5c-${parsed.iso}`,
      dateIso: parsed.iso,
      displayDate: parsed.display,
      category: 'provenance',
      severity: 'neutral',
      title: label,
      detail,
      badge: 'V5C / Keeper',
      icon: 'v5c',
    });
  };

  if (dvla?.dateOfLastV5CIssued) {
    addV5cEvent(
      dvla.dateOfLastV5CIssued,
      'Latest V5C Logbook Issued',
      'Usually indicates a keeper change, address update, or registration transfer.',
    );
  }
  for (const d of prov?.v5cIssueDates ?? []) {
    addV5cEvent(d, 'V5C Logbook Issued', 'Recorded on official DVLA / Experian register.');
  }
  for (const k of prov?.keeperChanges ?? []) {
    if (k.lastKeeperChangeDate) {
      addV5cEvent(
        k.lastKeeperChangeDate,
        'Keeper Change Recorded',
        k.previousKeepersCount !== null
          ? `Recorded previous keepers: ${k.previousKeepersCount}`
          : undefined,
      );
    }
  }

  // 4. Experian AutoCheck Provenance Events (Finance, Stolen, Write-Off, Plate/Colour, Import/Export/Scrap)
  if (prov) {
    prov.financeItems.forEach((fin, idx) => {
      const parsed = normaliseDateForSort(fin.startDate);
      if (!parsed) return;
      events.push({
        id: `fin-${idx}-${parsed.iso}`,
        dateIso: parsed.iso,
        displayDate: parsed.display,
        category: 'provenance',
        severity: 'critical',
        title: `Active Finance Agreement — ${fin.financeCompany ?? 'Finance Lender'}`,
        subtitle: [
          fin.financeType,
          fin.termMonths ? `${fin.termMonths} months` : null,
          fin.agreementNumber ? `Ref: ${fin.agreementNumber}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
        detail: fin.contactNumber ? `Lender tel: ${fin.contactNumber}` : undefined,
        badge: 'FINANCE',
        icon: 'finance',
      });
    });

    prov.stolenItems.forEach((st, idx) => {
      const parsed = normaliseDateForSort(st.dateReported);
      if (!parsed) return;
      events.push({
        id: `stolen-${idx}-${parsed.iso}`,
        dateIso: parsed.iso,
        displayDate: parsed.display,
        category: 'provenance',
        severity: 'critical',
        title: 'Reported Stolen (PNC Police Marker)',
        subtitle: st.policeForce ?? 'UK Police National Computer',
        detail: st.contactNumber ? `Police tel: ${st.contactNumber}` : undefined,
        badge: 'STOLEN',
        icon: 'stolen',
      });
    });

    prov.writeOffItems.forEach((wo, idx) => {
      const parsed = normaliseDateForSort(wo.dateOfLoss ?? wo.dateOfMiaftrEntry);
      if (!parsed) return;
      events.push({
        id: `writeoff-${idx}-${parsed.iso}`,
        dateIso: parsed.iso,
        displayDate: parsed.display,
        category: 'provenance',
        severity: 'critical',
        title: `Insurance Write-Off${wo.category ? ` — Category ${wo.category}` : ''}`,
        subtitle: [wo.categoryDesc, wo.causeOfDamage, wo.insurerName].filter(Boolean).join(' · '),
        detail:
          wo.damageLocations.length > 0
            ? `Damage areas: ${wo.damageLocations.join(', ')}`
            : wo.vehicleStatus ?? undefined,
        badge: wo.category ? `CAT ${wo.category}` : 'WRITE-OFF',
        icon: 'writeoff',
      });
    });

    prov.plateTransfers.forEach((pt, idx) => {
      const parsed = normaliseDateForSort(pt.transferDate);
      if (!parsed) return;
      events.push({
        id: `plate-${idx}-${parsed.iso}`,
        dateIso: parsed.iso,
        displayDate: parsed.display,
        category: 'provenance',
        severity: 'neutral',
        title: 'Registration Plate Transfer',
        subtitle: [pt.previousVrm, pt.currentVrm].filter(Boolean).join(' → '),
        detail: pt.transferType ?? undefined,
        badge: 'PLATE CHANGE',
        icon: 'plate',
      });
    });

    prov.colourChanges.forEach((col, idx) => {
      const parsed = normaliseDateForSort(col.dateChanged);
      if (!parsed) return;
      events.push({
        id: `colour-${idx}-${parsed.iso}`,
        dateIso: parsed.iso,
        displayDate: parsed.display,
        category: 'provenance',
        severity: 'warning',
        title: 'Vehicle Colour Changed',
        subtitle: `${col.previousColour ?? 'Previous colour'} → ${prov.currentColour ?? 'Current colour'}`,
        badge: 'COLOUR',
        icon: 'colour',
      });
    });

    if (prov.isScrapped && prov.scrappedDate) {
      const parsed = normaliseDateForSort(prov.scrappedDate);
      if (parsed) {
        events.push({
          id: `scrapped-${parsed.iso}`,
          dateIso: parsed.iso,
          displayDate: parsed.display,
          category: 'provenance',
          severity: 'critical',
          title: 'Vehicle Marked Scrapped',
          detail: prov.certificateOfDestructionIssued
            ? 'Certificate of Destruction issued.'
            : 'Recorded as scrapped on DVLA register.',
          badge: 'SCRAPPED',
          icon: 'writeoff',
        });
      }
    }

    if ((prov.isExported || prov.wasExported) && prov.exportedDate) {
      const parsed = normaliseDateForSort(prov.exportedDate);
      if (parsed) {
        events.push({
          id: `exported-${parsed.iso}`,
          dateIso: parsed.iso,
          displayDate: parsed.display,
          category: 'provenance',
          severity: 'warning',
          title: prov.isExported ? 'Marked for Export' : 'Previously Exported',
          badge: 'EXPORT',
          icon: 'car',
        });
      }
    }

    if (prov.isImported && prov.importedDate) {
      const parsed = normaliseDateForSort(prov.importedDate);
      if (parsed) {
        events.push({
          id: `imported-${parsed.iso}`,
          dateIso: parsed.iso,
          displayDate: parsed.display,
          category: 'provenance',
          severity: 'warning',
          title: prov.isNonEuImport ? 'Non-EU Import Recorded' : 'Vehicle Imported to UK',
          badge: 'IMPORT',
          icon: 'car',
        });
      }
    }
  }

  // 5. SalvageGuide Auction Lots
  salvageRecords.forEach((rec, idx) => {
    const parsed = normaliseDateForSort(rec.lotDate);
    if (!parsed) return;
    events.push({
      id: `salvage-${rec.recordId}-${idx}`,
      dateIso: parsed.iso,
      displayDate: parsed.display,
      category: 'salvage',
      severity: 'critical',
      title: rec.lotDesc || `Salvage Auction Lot #${rec.recordId}`,
      subtitle: [rec.location, rec.primaryDamage].filter(Boolean).join(' · '),
      detail: rec.secondaryDamage ?? undefined,
      badge: item.salvageData?.sandboxMode ? 'SALVAGE (SANDBOX)' : 'SALVAGE LOT',
      mileage: typeof rec.mileage === 'number' ? `${rec.mileage.toLocaleString()} mi` : undefined,
      thumbnailUrl: rec.externalImageUrls[0],
      icon: 'salvage',
    });
  });

  // 6. Historical Sales Adverts & Auction Listings (OSINT)
  adverts.forEach((adv, idx) => {
    const parsed = normaliseDateForSort(adv.publishedDate);
    if (!parsed) return;
    events.push({
      id: `adv-${adv.id}-${idx}`,
      dateIso: parsed.iso,
      displayDate: parsed.display,
      category: 'sales',
      severity:
        adv.status === 'Salvage Auction' || adv.status === 'Salvage / Auction'
          ? 'critical'
          : 'neutral',
      title: adv.title,
      subtitle: [adv.platform, adv.lotNumber ? `Lot ${adv.lotNumber}` : null]
        .filter(Boolean)
        .join(' · '),
      detail: adv.snippet,
      badge: adv.status,
      price: adv.price,
      mileage: adv.mileage,
      url: adv.url,
      thumbnailUrl: adv.thumbnailUrl ?? adv.imageUrl,
      icon: 'advert',
    });
  });

  // 7. Dated Forum / Social Sightings
  sightings.forEach((s, idx) => {
    const parsed = normaliseDateForSort(s.date);
    if (!parsed) return;
    events.push({
      id: `sight-${s.id}-${idx}`,
      dateIso: parsed.iso,
      displayDate: parsed.display,
      category: 'sales',
      severity: 'neutral',
      title: s.title,
      subtitle: s.sourceDomain,
      detail: s.snippet,
      badge: s.category,
      url: s.url,
      thumbnailUrl: s.thumbnailUrl ?? s.imageUrl,
      icon: 'advert',
    });
  });

  // Sort newest first
  return events.sort((a, b) => b.dateIso.localeCompare(a.dateIso));
}

function renderEventIcon(icon: TimelineEvent['icon']) {
  switch (icon) {
    case 'mot_pass':
      return <CheckCircle2 className="h-4 w-4 text-emerald-600" />;
    case 'mot_fail':
      return <Wrench className="h-4 w-4 text-amber-600" />;
    case 'salvage':
      return <Gavel className="h-4 w-4 text-rose-600" />;
    case 'finance':
      return <Landmark className="h-4 w-4 text-rose-600" />;
    case 'stolen':
    case 'writeoff':
      return <ShieldAlert className="h-4 w-4 text-rose-600" />;
    case 'advert':
      return <Tag className="h-4 w-4 text-blue-600" />;
    case 'v5c':
      return <FileCheck2 className="h-4 w-4 text-indigo-600" />;
    case 'plate':
      return <RefreshCw className="h-4 w-4 text-slate-600" />;
    case 'colour':
      return <Palette className="h-4 w-4 text-amber-600" />;
    default:
      return <Car className="h-4 w-4 text-slate-600" />;
  }
}

interface VehicleTimelineProps {
  item: ScanBatchItem;
  compact?: boolean;
  onOpenFullTimeline?: () => void;
}

export const VehicleTimeline: FC<VehicleTimelineProps> = ({
  item,
  compact = false,
  onOpenFullTimeline,
}) => {
  const [filter, setFilter] = useState<TimelineCategory>('all');
  const allEvents = useMemo(() => buildVehicleTimelineEvents(item), [item]);

  const filteredEvents = useMemo(() => {
    const list =
      filter === 'all' ? allEvents : allEvents.filter((e) => e.category === filter);
    return compact ? list.slice(0, 5) : list;
  }, [allEvents, filter, compact]);

  const counts = useMemo(
    () => ({
      all: allEvents.length,
      mot: allEvents.filter((e) => e.category === 'mot').length,
      sales: allEvents.filter((e) => e.category === 'sales').length,
      provenance: allEvents.filter((e) => e.category === 'provenance').length,
      salvage: allEvents.filter((e) => e.category === 'salvage').length,
    }),
    [allEvents],
  );

  // Detect notable timeline sequence alerts (e.g. quick flip within 60 days of salvage/write-off)
  const sequenceWarning = useMemo(() => {
    const salvageOrWriteOff = allEvents.find(
      (e) => e.category === 'salvage' || e.icon === 'writeoff',
    );
    const newerV5c = salvageOrWriteOff
      ? allEvents.find(
          (e) =>
            e.icon === 'v5c' &&
            e.dateIso >= salvageOrWriteOff.dateIso &&
            (Date.parse(e.dateIso) - Date.parse(salvageOrWriteOff.dateIso)) / 86_400_000 <= 90,
        )
      : null;

    if (salvageOrWriteOff && newerV5c) {
      return `V5C logbook changed on ${newerV5c.displayDate} shortly after a ${salvageOrWriteOff.badge ?? 'salvage/loss'} event (${salvageOrWriteOff.displayDate}) — verify repair receipts and geometry alignment.`;
    }
    return null;
  }, [allEvents]);

  const filterPills: Array<{ id: TimelineCategory; label: string; count: number }> = [
    { id: 'all', label: 'All Events', count: counts.all },
    { id: 'mot', label: 'MOT & Miles', count: counts.mot },
    { id: 'sales', label: 'Adverts & Auctions', count: counts.sales },
    { id: 'provenance', label: 'V5C & Provenance', count: counts.provenance },
    { id: 'salvage', label: 'Salvage', count: counts.salvage },
  ];

  return (
    <section className="cv-card rounded-2xl p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
            <Clock className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">
              Vehicle Life Story Timeline
            </h2>
            <p className="text-[11px] text-slate-500">
              {allEvents.length} chronological milestone{allEvents.length === 1 ? '' : 's'} across
              DVLA, MOT, Provenance, Salvage &amp; Adverts
            </p>
          </div>
        </div>

        {compact && onOpenFullTimeline && allEvents.length > 5 && (
          <button
            type="button"
            onClick={onOpenFullTimeline}
            className="rounded-full bg-blue-50 px-3 py-1 text-[11px] font-bold text-blue-700 ring-1 ring-blue-200 hover:bg-blue-600 hover:text-white"
          >
            View all {allEvents.length}
          </button>
        )}
      </div>

      {sequenceWarning && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span className="font-medium leading-relaxed">{sequenceWarning}</span>
        </div>
      )}

      {!compact && allEvents.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-1.5">
          {filterPills
            .filter((p) => p.id === 'all' || p.count > 0)
            .map((pill) => {
              const active = filter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setFilter(pill.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  <span>{pill.label}</span>
                  <span
                    className={`rounded-full px-1.5 text-[10px] font-bold ${
                      active ? 'bg-white/20 text-white' : 'bg-white text-slate-700'
                    }`}
                  >
                    {pill.count}
                  </span>
                </button>
              );
            })}
        </div>
      )}

      {filteredEvents.length === 0 ? (
        <div className="rounded-2xl border border-slate-100 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
          No dated history events available for this filter yet.
        </div>
      ) : (
        <ol className="relative ml-3 space-y-4 border-l-2 border-slate-200/90 pl-5">
          {filteredEvents.map((ev) => {
            const dotStyle =
              ev.severity === 'critical'
                ? 'border-rose-300 bg-rose-50'
                : ev.severity === 'warning'
                  ? 'border-amber-300 bg-amber-50'
                  : ev.severity === 'positive'
                    ? 'border-emerald-300 bg-emerald-50'
                    : 'border-blue-200 bg-white';

            const cardBorder =
              ev.severity === 'critical'
                ? 'border-rose-200 bg-rose-50/40'
                : ev.severity === 'warning'
                  ? 'border-amber-200 bg-amber-50/40'
                  : 'border-slate-200/80 bg-slate-50/50';

            return (
              <li key={ev.id} className="relative">
                <span
                  className={`absolute -left-[31px] top-2.5 flex h-7 w-7 items-center justify-center rounded-full border-2 shadow-2xs ${dotStyle}`}
                >
                  {renderEventIcon(ev.icon)}
                </span>

                <div className={`rounded-2xl border p-3.5 ${cardBorder}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-slate-600">
                        <Calendar className="h-3 w-3 text-slate-400" />
                        {ev.displayDate}
                      </span>
                      {ev.badge && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            ev.severity === 'critical'
                              ? 'bg-rose-100 text-rose-700'
                              : ev.severity === 'warning'
                                ? 'bg-amber-100 text-amber-800'
                                : ev.severity === 'positive'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-white text-slate-700 ring-1 ring-slate-200'
                          }`}
                        >
                          {ev.badge}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {ev.price && (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-extrabold text-emerald-800 ring-1 ring-emerald-200">
                          {ev.price}
                        </span>
                      )}
                      {ev.mileage && (
                        <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">
                          {ev.mileage}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-1.5 flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-xs font-extrabold text-slate-900 sm:text-sm">
                        {ev.title}
                      </h3>
                      {ev.subtitle && (
                        <p className="mt-0.5 text-xs font-medium text-slate-600">{ev.subtitle}</p>
                      )}
                      {ev.detail && (
                        <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-500">
                          {ev.detail}
                        </p>
                      )}
                    </div>

                    {ev.url && (
                      <a
                        href={ev.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl bg-white px-2.5 text-[11px] font-bold text-blue-700 ring-1 ring-blue-200 hover:bg-blue-600 hover:text-white"
                      >
                        <span>Source</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {!compact && allEvents.length > 0 && (
        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-400">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          Undated web mentions appear in the Web Intel tab; dated auction/sales listings are automatically woven in above.
        </p>
      )}
    </section>
  );
};
