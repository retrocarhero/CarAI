import type { ScanBatchItem, SupplierCheckStatus } from '../types/plateIntel';

export type UnifiedVerdictLevel = 'critical' | 'warning' | 'incomplete' | 'clear';

export interface UnifiedVehicleVerdict {
  level: UnifiedVerdictLevel;
  headline: string;
  subDetail: string;
  criticalCount: number;
  warningCount: number;
  hasLiveSalvageAlert: boolean;
  hasLiveProvenanceAlert: boolean;
  isIncompleteCheck: boolean;
  provenanceChecked: boolean;
}

const INCOMPLETE_STATUSES = new Set<SupplierCheckStatus>([
  'partial',
  'unavailable',
  'supplier_timeout',
  'invalid_response',
]);

function hasIncompleteStatus(statuses?: Record<string, SupplierCheckStatus | undefined>): boolean {
  if (!statuses) return false;
  return Object.values(statuses).some((s) => Boolean(s && INCOMPLETE_STATUSES.has(s)));
}

/**
 * Single authoritative verdict engine used identically across DossierScreen,
 * CaptureScreen, ForecourtRadar, HistoryScreen, and exported Branded PDFs.
 *
 * Core safety rule: Missing, timed-out, malformed, sandboxed, or partial supplier
 * responses NEVER produce a misleading "All Clear" green verdict.
 */
export function computeUnifiedVerdict(item: ScanBatchItem): UnifiedVehicleVerdict {
  const redFlags = item.vehicleData?.redFlags ?? [];
  const criticalCount = redFlags.filter((f) => f.severity === 'critical').length;
  const warningCount = redFlags.filter((f) => f.severity === 'warning').length;

  const prov = item.provenanceData?.provenance ?? null;
  const isProvSandbox = Boolean(item.provenanceData?.sandboxMode);
  const isSalvageSandbox = Boolean(item.salvageData?.sandboxMode);

  const salvageStatus = item.salvageData?.checkStatus;
  const salvageIncomplete =
    Boolean(salvageStatus && INCOMPLETE_STATUSES.has(salvageStatus)) ||
    (isSalvageSandbox && salvageStatus === 'not_performed');
  const provenanceStatusIncomplete = hasIncompleteStatus(item.provenanceData?.checkStatuses);
  const lookupStatusIncomplete = hasIncompleteStatus(item.vehicleData?.checkStatuses);

  const hasLiveSalvageAlert = Boolean(
    !isSalvageSandbox &&
      (item.salvageData?.salvageFound || salvageStatus === 'verified_adverse'),
  );

  const hasLiveProvenanceAlert = Boolean(
    prov &&
      !isProvSandbox &&
      (prov.financeCount > 0 ||
        prov.stolenCount > 0 ||
        prov.writeOffCount > 0 ||
        prov.isScrapped ||
        prov.certificateOfDestructionIssued ||
        prov.highRiskCount > 0),
  );

  const dvlaMissing = !item.vehicleData?.dvla;
  const dvsaMissing = !item.vehicleData?.dvsa;
  const provenancePartialErr = Boolean(
    item.provenanceData?.errors && item.provenanceData.errors.length > 0,
  );
  const hasStageErrors =
    item.stages.vehicle === 'error' ||
    item.stages.vehicle === 'partial' ||
    item.stages.salvage === 'error' ||
    item.stages.provenance === 'error' ||
    provenancePartialErr ||
    salvageIncomplete ||
    provenanceStatusIncomplete ||
    lookupStatusIncomplete;

  const provenanceChecked = Boolean(
    prov && !isProvSandbox && !provenanceStatusIncomplete,
  );
  const isIncompleteCheck = hasStageErrors || (dvlaMissing && dvsaMissing);

  if (hasLiveProvenanceAlert || hasLiveSalvageAlert) {
    const reasons: string[] = [];
    if (prov && prov.stolenCount > 0 && !isProvSandbox) reasons.push('Stolen (PNC)');
    if (prov && prov.financeCount > 0 && !isProvSandbox) reasons.push('Active Finance');
    if (prov && prov.writeOffCount > 0 && !isProvSandbox) {
      reasons.push(
        prov.writeOffItems[0]?.category
          ? `Cat ${prov.writeOffItems[0].category} Write-Off`
          : 'Insurance Write-Off',
      );
    }
    if ((prov?.isScrapped || prov?.certificateOfDestructionIssued) && !isProvSandbox) {
      reasons.push('Scrapped');
    }
    if (hasLiveSalvageAlert) reasons.push('Salvage Auction History');

    return {
      level: 'critical',
      headline: `High Risk Alert: ${reasons.join(' · ')} — inspect carefully`,
      subDetail: 'Official bureau or UK salvage auction markers recorded against this vehicle.',
      criticalCount,
      warningCount,
      hasLiveSalvageAlert,
      hasLiveProvenanceAlert,
      isIncompleteCheck,
      provenanceChecked,
    };
  }

  if (criticalCount > 0) {
    return {
      level: 'critical',
      headline: `${criticalCount} critical DVLA/MOT risk${criticalCount === 1 ? '' : 's'} detected — inspect carefully`,
      subDetail: provenanceChecked
        ? 'No adverse Experian provenance records found, but critical DVLA/MOT risks require inspection.'
        : 'Official Finance, Stolen & Write-Off provenance has not been verified yet.',
      criticalCount,
      warningCount,
      hasLiveSalvageAlert,
      hasLiveProvenanceAlert,
      isIncompleteCheck,
      provenanceChecked,
    };
  }

  if (isIncompleteCheck) {
    return {
      level: 'incomplete',
      headline: 'Partial check — one or more data sources could not be verified',
      subDetail:
        'Missing, timed-out, or invalid supplier responses do NOT confirm a clear vehicle history. Review warnings and retry failed sources.',
      criticalCount,
      warningCount,
      hasLiveSalvageAlert,
      hasLiveProvenanceAlert,
      isIncompleteCheck: true,
      provenanceChecked,
    };
  }

  if (warningCount > 0) {
    return {
      level: 'warning',
      headline: `${warningCount} advisory notice${warningCount === 1 ? '' : 's'} found`,
      subDetail: provenanceChecked
        ? 'No adverse Experian provenance records found; review advisory items before buying.'
        : 'DVLA/MOT advisories found; unlock Experian Provenance for Finance, Stolen & Write-Off.',
      criticalCount,
      warningCount,
      hasLiveSalvageAlert,
      hasLiveProvenanceAlert,
      isIncompleteCheck,
      provenanceChecked,
    };
  }

  return {
    level: 'clear',
    headline: provenanceChecked
      ? 'No adverse issues recorded across checked DVLA, MOT & Experian sources'
      : 'No issues recorded in DVLA & MOT — Provenance not yet checked',
    subDetail: provenanceChecked
      ? 'No finance, stolen, write-off, mileage drop, or export markers were returned at time of check. Always complete a physical inspection.'
      : 'Free DVLA/MOT checks returned no flags. Run Official Provenance & SalvageGuide for Finance, Stolen & Cat S/N coverage.',
    criticalCount,
    warningCount,
    hasLiveSalvageAlert,
    hasLiveProvenanceAlert,
    isIncompleteCheck: false,
    provenanceChecked,
  };
}
