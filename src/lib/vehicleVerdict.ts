import type { ScanBatchItem } from '../types/plateIntel';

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

/**
 * Single authoritative verdict engine used identically across DossierScreen,
 * CaptureScreen, ForecourtRadar, HistoryScreen, and the exported Branded PDF (#11, #14).
 * Never displays a misleading "All Clear" green verdict when DVLA/DVSA or Experian failed.
 */
export function computeUnifiedVerdict(item: ScanBatchItem): UnifiedVehicleVerdict {
  const redFlags = item.vehicleData?.redFlags ?? [];
  const criticalCount = redFlags.filter((f) => f.severity === 'critical').length;
  const warningCount = redFlags.filter((f) => f.severity === 'warning').length;

  const prov = item.provenanceData?.provenance ?? null;
  const isProvSandbox = Boolean(item.provenanceData?.sandboxMode);
  const isSalvageSandbox = Boolean(item.salvageData?.sandboxMode);

  const hasLiveSalvageAlert = Boolean(item.salvageData?.salvageFound && !isSalvageSandbox);
  const hasLiveProvenanceAlert = Boolean(
    prov &&
      !isProvSandbox &&
      (prov.financeCount > 0 ||
        prov.stolenCount > 0 ||
        prov.writeOffCount > 0 ||
        prov.isScrapped ||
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
    provenancePartialErr;

  const provenanceChecked = Boolean(prov && !isProvSandbox);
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
    if (prov?.isScrapped && !isProvSandbox) reasons.push('Scrapped');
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
        ? 'Official Experian provenance is clear, but critical DVLA/MOT risks require inspection.'
        : 'Official Finance, Stolen & Write-Off provenance has not been run yet.',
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
      headline: 'Partial check — one or more data sources could not load',
      subDetail:
        'Missing checks do NOT guarantee a clear vehicle history. Review warnings and retry failed sources.',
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
        ? 'Experian provenance clear; review advisory items before buying.'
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
      ? 'All checked DVLA, MOT & Experian Provenance records clear'
      : 'DVLA & MOT checks clear — Provenance not yet checked',
    subDetail: provenanceChecked
      ? 'No finance, stolen, write-off, mileage drop, or export markers found at time of check.'
      : 'Free DVLA/MOT checks passed. Run Official Provenance & SalvageGuide for Finance, Stolen & Cat S/N coverage.',
    criticalCount,
    warningCount,
    hasLiveSalvageAlert,
    hasLiveProvenanceAlert,
    isIncompleteCheck: false,
    provenanceChecked,
  };
}

