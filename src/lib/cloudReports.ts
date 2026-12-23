import { supabase } from './supabaseClient';
import type { ScanBatchItem, ScanHistoryEntry } from '../types/plateIntel';
import { formatUkVrm } from './vrm';

interface UserReportRow {
  id: string;
  vrm: string;
  normalised_vrm: string;
  make: string;
  model: string;
  colour: string;
  year_of_manufacture: number | null;
  is_paid: boolean;
  red_flag_count: number;
  critical_flag_count: number;
  source: ScanHistoryEntry['source'];
  report_snapshot: {
    vehicleData?: ScanHistoryEntry['vehicleData'];
    osintData?: ScanHistoryEntry['osintData'];
    salvageData?: ScanHistoryEntry['salvageData'];
    provenanceData?: ScanHistoryEntry['provenanceData'];
    enhancedData?: ScanHistoryEntry['enhancedData'];
  };
  created_at: string;
}

/**
 * Loads permanent, account-isolated customer reports from Supabase `public.user_reports`
 * so paid reports survive device changes, reinstalls, and browser cache clears (#15, #17).
 */
export async function fetchCloudReports(userId: string): Promise<ScanHistoryEntry[]> {
  if (!supabase || !userId) return [];
  try {
    const { data, error } = await supabase
      .from('user_reports')
      .select(
        'id, vrm, normalised_vrm, make, model, colour, year_of_manufacture, is_paid, red_flag_count, critical_flag_count, source, report_snapshot, created_at',
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error || !Array.isArray(data)) return [];

    return (data as UserReportRow[]).map((row) => ({
      id: row.id,
      cloudReportId: row.id,
      isPaid: row.is_paid,
      vrm: row.vrm || formatUkVrm(row.normalised_vrm),
      normalisedVrm: row.normalised_vrm,
      scannedAt: row.created_at,
      make: row.make || 'UNKNOWN',
      model: row.model || '',
      colour: row.colour || 'Unknown',
      yearOfManufacture: row.year_of_manufacture ?? undefined,
      vehicleData: row.report_snapshot?.vehicleData ?? null,
      osintData: row.report_snapshot?.osintData ?? null,
      salvageData: row.report_snapshot?.salvageData ?? null,
      provenanceData: row.report_snapshot?.provenanceData ?? null,
      enhancedData: row.report_snapshot?.enhancedData ?? null,
      redFlagCount: row.red_flag_count,
      criticalFlagCount: row.critical_flag_count,
      source: row.source ?? 'manual',
    }));
  } catch {
    return [];
  }
}

/**
 * Returns true if the scan item contains mock, sample, or sandbox vehicle data
 * that MUST NEVER be stored as a genuine customer report.
 */
export function isDemoOrSandboxItem(item: ScanBatchItem): boolean {
  return Boolean(
    item.candidate.source === 'demo' ||
      item.vehicleData?.isDemoData ||
      item.osintData?.isDemoData ||
      item.provenanceData?.isDemoData ||
      item.provenanceData?.sandboxMode ||
      item.salvageData?.isDemoData ||
      item.salvageData?.sandboxMode ||
      item.enhancedData?.isDemoData ||
      item.enhancedData?.sandboxMode,
  );
}

/**
 * Saves an immutable report snapshot to `public.user_reports` in Supabase.
 * Paid snapshots are append-only and strictly reject demo/mock/sandbox data.
 */
export async function saveCloudReportSnapshot(
  userId: string,
  item: ScanBatchItem,
): Promise<string | null> {
  if (!supabase || !userId) return null;
  if (isDemoOrSandboxItem(item)) return null;

  const dvla = item.vehicleData?.dvla ?? null;
  const dvsa = item.vehicleData?.dvsa ?? null;
  const flags = item.vehicleData?.redFlags ?? [];
  const isPaid = Boolean(
    (item.provenanceData?.provenance && !item.provenanceData.sandboxMode) ||
      (item.salvageData && !item.salvageData.sandboxMode) ||
      (item.enhancedData && !item.enhancedData.sandboxMode && !item.enhancedData.isDemoData) ||
      item.osintData?.premium_full_guide,
  );

  try {
    const { data, error } = await supabase
      .from('user_reports')
      .insert({
        user_id: userId,
        vrm: item.candidate.formatted || formatUkVrm(item.candidate.normalised),
        normalised_vrm: item.candidate.normalised,
        make: dvla?.make ?? dvsa?.make ?? item.provenanceData?.provenance?.manufacturer ?? 'UNKNOWN',
        model: dvsa?.model ?? item.provenanceData?.provenance?.model ?? '',
        colour: dvla?.colour ?? dvsa?.primaryColour ?? 'Unknown',
        year_of_manufacture: dvla?.yearOfManufacture ?? null,
        is_paid: isPaid,
        red_flag_count: flags.length,
        critical_flag_count: flags.filter((f) => f.severity === 'critical').length,
        source: item.candidate.source,
        report_snapshot: {
          vehicleData: item.vehicleData,
          osintData: item.osintData,
          salvageData: item.salvageData,
          provenanceData: item.provenanceData,
          enhancedData: item.enhancedData ?? null,
        },
      })
      .select('id')
      .single();

    if (error || !data?.id) return null;
    return String(data.id);
  } catch {
    return null;
  }
}

export async function deleteCloudFreeReport(userId: string, cloudReportId: string): Promise<void> {
  if (!supabase || !userId || !cloudReportId) return;
  try {
    await supabase
      .from('user_reports')
      .delete()
      .eq('id', cloudReportId)
      .eq('user_id', userId)
      .eq('is_paid', false);
  } catch {
    // Non-blocking
  }
}

