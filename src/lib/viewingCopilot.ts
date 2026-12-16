import { supabase } from './supabaseClient';
import { loadSavedApiMode } from './plateIntelApi';
import type { ApiMode, ScanBatchItem } from '../types/plateIntel';

export type ChecklistItemStatus = 'unchecked' | 'pass' | 'issue';

export interface SavedViewingState {
  statuses: Record<string, ChecklistItemStatus>;
  notes: string;
  updatedAt: string;
}

export interface AdvertContradiction {
  severity: 'High' | 'Medium' | 'Low';
  sellerClaim: string;
  officialRecord: string;
  buyerAdvice: string;
}

export interface AdvertCrossCheckResult {
  trustScore: number;
  verdict: string;
  contradictions: AdvertContradiction[];
  verifiedClaims: string[];
  questionsToAskSeller: string[];
}

export interface PhotoDiagnoseResult {
  subjectIdentified: string;
  severity: 'High' | 'Medium' | 'Low' | 'OK';
  safeToDrive: boolean;
  diagnosis: string;
  estUkRepairCostGbp: string;
  recommendedAction: string;
}

const VIEWING_STORAGE_PREFIX = 'plateintel.viewing_copilot.v1.';

export function loadViewingState(normalisedVrm: string): SavedViewingState {
  if (typeof window === 'undefined') {
    return { statuses: {}, notes: '', updatedAt: new Date().toISOString() };
  }
  try {
    const raw = window.localStorage.getItem(`${VIEWING_STORAGE_PREFIX}${normalisedVrm}`);
    if (!raw) return { statuses: {}, notes: '', updatedAt: new Date().toISOString() };
    const parsed = JSON.parse(raw) as Partial<SavedViewingState>;
    return {
      statuses: parsed.statuses && typeof parsed.statuses === 'object' ? parsed.statuses : {},
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return { statuses: {}, notes: '', updatedAt: new Date().toISOString() };
  }
}

export function saveViewingState(normalisedVrm: string, state: SavedViewingState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${VIEWING_STORAGE_PREFIX}${normalisedVrm}`,
      JSON.stringify({ ...state, updatedAt: new Date().toISOString() }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function buildOfficialFactsForCopilot(item: ScanBatchItem) {
  const dvla = item.vehicleData?.dvla ?? null;
  const dvsa = item.vehicleData?.dvsa ?? null;
  const prov = item.provenanceData?.provenance ?? null;
  const latestMot = dvsa?.motTests?.[0];

  const motSummary = (dvsa?.motTests ?? [])
    .slice(0, 3)
    .map((t) => {
      const defects = t.defects.map((d) => `${d.type}: ${d.text}`).join('; ');
      return `${t.completedDate.slice(0, 10)} ${t.testResult} (${t.odometerValue ?? '?'} mi)${defects ? ` — ${defects}` : ''}`;
    })
    .join(' | ');

  const salvageSummary =
    item.salvageData?.salvageFound && !item.salvageData.sandboxMode
      ? item.salvageData.records
          .map((r) => `${r.lotDesc ?? 'Salvage Lot'} (${r.lotDate ?? '?'}, ${r.primaryDamage ?? '?'})`)
          .join('; ')
      : item.salvageData?.sandboxMode
        ? 'Salvage check in sandbox mode'
        : 'No salvage auction lots found';

  const provenanceSummary =
    prov && !item.provenanceData?.sandboxMode
      ? `Finance agreements: ${prov.financeCount}; Stolen markers: ${prov.stolenCount}; Write-offs: ${prov.writeOffCount}; Scrapped: ${prov.isScrapped ? 'Yes' : 'No'}; Plate changes: ${prov.plateTransfersCount}`
      : 'Not verified live';

  return {
    vehicleDesc: [dvla?.yearOfManufacture, dvla?.make ?? dvsa?.make, dvsa?.model]
      .filter(Boolean)
      .join(' '),
    colour: dvla?.colour ?? dvsa?.primaryColour,
    fuelType: dvla?.fuelType ?? dvsa?.fuelType,
    engineCapacity: dvla?.engineCapacity,
    yearOfManufacture: dvla?.yearOfManufacture,
    taxStatus: dvla?.taxStatus,
    motStatus: dvla?.motStatus,
    motExpiryDate: dvla?.motExpiryDate,
    latestMileage: latestMot?.odometerValue,
    dateOfLastV5C: dvla?.dateOfLastV5CIssued,
    previousKeepers: prov?.keeperChanges[0]?.previousKeepersCount ?? null,
    motSummary: motSummary || undefined,
    salvageSummary,
    provenanceSummary,
  };
}

export async function runAdvertCrossCheck(params: {
  item: ScanBatchItem;
  advertText: string;
  advertUrl?: string;
  imageBase64?: string;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  mode?: ApiMode;
}): Promise<AdvertCrossCheckResult> {
  const mode = params.mode ?? loadSavedApiMode();
  if (mode === 'mock') {
    await new Promise((r) => setTimeout(r, 450));
    return {
      trustScore: 62,
      verdict: '2 discrepancies spotted between the advert claims and official UK vehicle records.',
      contradictions: [
        {
          severity: 'High',
          sellerClaim: 'Advert implies clean MOT / no issues',
          officialRecord:
            'DVSA MOT history records recent advisories that should be verified on viewing.',
          buyerAdvice: 'Ask for invoices proving those advisory items were actually repaired.',
        },
        {
          severity: 'Medium',
          sellerClaim: 'Long-term ownership / FSH implied',
          officialRecord: `Latest V5C issued ${params.item.vehicleData?.dvla?.dateOfLastV5CIssued ?? 'recently'}.`,
          buyerAdvice: 'Inspect the physical V5C logbook and stamped service invoices matching VIN.',
        },
      ],
      verifiedClaims: ['Registration mark, colour, and core DVLA specification align.'],
      questionsToAskSeller: [
        'Do you have dated garage receipts showing the latest MOT advisories were rectified?',
        'Can I view the V5C logbook in your name at the address shown on the document?',
        'When was the last timing belt/chain and gearbox fluid service completed?',
      ],
    };
  }

  if (!supabase) {
    throw new Error('Supabase client is not configured.');
  }

  const { data, error } = await supabase.functions.invoke<{
    success: boolean;
    result?: AdvertCrossCheckResult;
    error?: string;
  }>('viewing-copilot', {
    body: {
      mode: 'advert_crosscheck',
      vrm: params.item.candidate.formatted,
      advertText: params.advertText,
      advertUrl: params.advertUrl,
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
      officialFacts: buildOfficialFactsForCopilot(params.item),
    },
  });

  if (error || !data?.success || !data.result) {
    throw new Error(data?.error || error?.message || 'Advert cross-check failed.');
  }

  return data.result;
}

export async function runViewingPhotoDiagnosis(params: {
  item: ScanBatchItem;
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  userNote?: string;
  mode?: ApiMode;
}): Promise<PhotoDiagnoseResult> {
  const mode = params.mode ?? loadSavedApiMode();
  if (mode === 'mock') {
    await new Promise((r) => setTimeout(r, 450));
    return {
      subjectIdentified: 'Dashboard Amber Engine Management Light (EML) — Demo',
      severity: 'Medium',
      safeToDrive: true,
      diagnosis:
        'An illuminated amber EML indicates a stored powertrain or emissions fault code (commonly O2 sensor, EGR valve, or boost leak).',
      estUkRepairCostGbp: '£120 – £480',
      recommendedAction:
        'Scan with an OBD-II reader before buying and request a diagnostic report or £300+ discount.',
    };
  }

  if (!supabase) {
    throw new Error('Supabase client is not configured.');
  }

  const dvla = params.item.vehicleData?.dvla;
  const dvsa = params.item.vehicleData?.dvsa;
  const vehicleDesc = [dvla?.yearOfManufacture, dvla?.make ?? dvsa?.make, dvsa?.model]
    .filter(Boolean)
    .join(' ');

  const { data, error } = await supabase.functions.invoke<{
    success: boolean;
    result?: PhotoDiagnoseResult;
    error?: string;
  }>('viewing-copilot', {
    body: {
      mode: 'photo_diagnose',
      vrm: params.item.candidate.formatted,
      vehicleDesc,
      userNote: params.userNote,
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
    },
  });

  if (error || !data?.success || !data.result) {
    throw new Error(data?.error || error?.message || 'Viewing photo diagnosis failed.');
  }

  return data.result;
}
