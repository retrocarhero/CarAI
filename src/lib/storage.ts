import type { ScanBatchItem, ScanHistoryEntry } from '../types/plateIntel';
import { formatUkVrm } from './vrm';

const STORAGE_KEY_PREFIX = 'carai.scan_history.v2.';
const MAX_HISTORY_ENTRIES = 100;

function historyKeyForUser(userId?: string | null): string {
  return `${STORAGE_KEY_PREFIX}${userId || 'anon'}`;
}

export function loadScanHistory(userId?: string | null): ScanHistoryEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(historyKeyForUser(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed as ScanHistoryEntry[];
  } catch {
    return [];
  }
}

export function saveScanHistory(entries: ScanHistoryEntry[], userId?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      historyKeyForUser(userId),
      JSON.stringify(entries.slice(0, MAX_HISTORY_ENTRIES)),
    );
  } catch (err) {
    console.warn('[Car AI] Failed to persist scan history:', err);
  }
}

export function upsertScanHistoryEntry(
  existing: ScanHistoryEntry[],
  item: ScanBatchItem,
  userId?: string | null,
  cloudReportId?: string | null,
): ScanHistoryEntry[] {
  const dvla = item.vehicleData?.dvla ?? null;
  const dvsa = item.vehicleData?.dvsa ?? null;
  const flags = item.vehicleData?.redFlags ?? [];
  const isPaid = Boolean(
    (item.provenanceData?.provenance && !item.provenanceData.sandboxMode) ||
      (item.salvageData && !item.salvageData.sandboxMode) ||
      item.osintData?.premium_full_guide,
  );

  const entry: ScanHistoryEntry = {
    id: cloudReportId || `${item.candidate.normalised}-${Date.now()}`,
    cloudReportId: cloudReportId ?? undefined,
    isPaid,
    vrm: item.candidate.formatted || formatUkVrm(item.candidate.normalised),
    normalisedVrm: item.candidate.normalised,
    scannedAt: item.completedAt ?? new Date().toISOString(),
    make: dvla?.make ?? dvsa?.make ?? 'UNKNOWN',
    model: dvsa?.model ?? 'Model Pending',
    colour: dvla?.colour ?? dvsa?.primaryColour ?? 'Unknown',
    yearOfManufacture: dvla?.yearOfManufacture,
    vehicleData: item.vehicleData,
    osintData: item.osintData,
    salvageData: item.salvageData,
    provenanceData: item.provenanceData,
    redFlagCount: flags.length,
    criticalFlagCount: flags.filter((f) => f.severity === 'critical').length,
    source: item.candidate.source,
  };

  // Preserve immutable paid snapshots; deduplicate only free scans per VRM
  const filtered = isPaid
    ? existing.filter((e) => e.id !== entry.id)
    : existing.filter((e) => e.isPaid || e.normalisedVrm !== entry.normalisedVrm);
  const next = [entry, ...filtered].slice(0, MAX_HISTORY_ENTRIES);
  saveScanHistory(next, userId);
  return next;
}

export function deleteHistoryEntry(
  existing: ScanHistoryEntry[],
  id: string,
  userId?: string | null,
): ScanHistoryEntry[] {
  const next = existing.filter((entry) => entry.id !== id);
  saveScanHistory(next, userId);
  return next;
}

export function clearScanHistory(userId?: string | null): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(historyKeyForUser(userId));
}

export function buildDossierMarkdown(entry: {
  vrm: string;
  normalisedVrm: string;
  scannedAt: string;
  vehicleData: ScanHistoryEntry['vehicleData'];
  osintData: ScanHistoryEntry['osintData'];
}): string {
  const dvla = entry.vehicleData?.dvla;
  const dvsa = entry.vehicleData?.dvsa;
  const flags = entry.vehicleData?.redFlags ?? [];
  const adverts = entry.osintData?.adverts ?? [];
  const sightings = entry.osintData?.sightings ?? [];
  const mentions = entry.osintData?.mentions ?? [];
  const photos = entry.osintData?.photos ?? [];

  const lines: string[] = [
    `# Car AI Vehicle Dossier — ${entry.vrm}`,
    ``,
    `- **Scanned At:** ${new Date(entry.scannedAt).toUTCString()}`,
    `- **Normalised VRM:** \`${entry.normalisedVrm}\``,
    `- **Vehicle:** ${dvla?.yearOfManufacture ?? '—'} ${dvla?.make ?? dvsa?.make ?? 'Unknown'} ${dvsa?.model ?? ''}`.trim(),
    `- **Colour:** ${dvla?.colour ?? dvsa?.primaryColour ?? 'Unknown'}`,
    `- **Fuel / Engine:** ${dvla?.fuelType ?? 'Unknown'}${dvla?.engineCapacity ? ` · ${dvla.engineCapacity} cc` : ''}`,
    `- **Tax Status:** ${dvla?.taxStatus ?? 'Unknown'}${dvla?.taxDueDate ? ` (Due: ${dvla.taxDueDate})` : ''}`,
    `- **MOT Status:** ${dvla?.motStatus ?? 'Unknown'}${dvla?.motExpiryDate ? ` (Expiry: ${dvla.motExpiryDate})` : ''}`,
    `- **Last V5C Issued:** ${dvla?.dateOfLastV5CIssued ?? 'Not reported'}`,
    `- **Export Marker:** ${dvla?.markedForExport ? 'YES' : 'No'}`,
    ``,
    `## Automated Red Flags (${flags.length})`,
  ];

  if (flags.length === 0) {
    lines.push(`- No automated anomalies detected.`);
  } else {
    for (const flag of flags) {
      lines.push(`- **[${flag.severity.toUpperCase()}] ${flag.title}**: ${flag.detail}`);
    }
  }

  lines.push(``, `## AI OSINT Executive Summary`);
  lines.push(entry.osintData?.executiveSummary ?? 'No OSINT summary available.');

  lines.push(``, `## MOT History (${dvsa?.motTests.length ?? 0} tests)`);
  for (const test of dvsa?.motTests ?? []) {
    const odo =
      typeof test.odometerValue === 'number'
        ? `${test.odometerValue.toLocaleString()} ${test.odometerUnit ?? 'MI'}`
        : 'N/A';
    lines.push(
      `- **${test.completedDate.slice(0, 10)}** — ${test.testResult} | Odometer: ${odo} | Defects: ${test.defects.length}`,
    );
    for (const defect of test.defects) {
      lines.push(`  - \`${defect.type}\`: ${defect.text}`);
    }
  }

  lines.push(``, `## Car Sales & Auction Adverts (${adverts.length})`);
  for (const adv of adverts) {
    const meta = [adv.platform, adv.status, adv.price, adv.mileage].filter(Boolean).join(' · ');
    lines.push(`- **[${adv.title}](${adv.url})** (${meta})`);
    lines.push(`  > ${adv.snippet}`);
  }

  lines.push(``, `## Web, Forum & Social Sightings (${sightings.length || mentions.length})`);
  if (sightings.length > 0) {
    for (const s of sightings) {
      lines.push(
        `- **[${s.category}] [${s.title}](${s.url})** (${s.sourceDomain}${s.date ? `, ${s.date}` : ''})`,
      );
      lines.push(`  > ${s.snippet}`);
    }
  } else {
    for (const m of mentions) {
      lines.push(
        `- **[${m.category}] [${m.title}](${m.url})** (${m.domain}${m.publishedDate ? `, ${m.publishedDate}` : ''})`,
      );
      lines.push(`  > ${m.snippet}`);
    }
  }

  lines.push(``, `## Indexed Web Photos (${photos.length})`);
  for (const p of photos) {
    lines.push(`- ${p.title} — ${p.sourceUrl}`);
  }

  return lines.join('\n');
}

export function buildDossierJson(entry: {
  vrm: string;
  normalisedVrm: string;
  scannedAt: string;
  vehicleData: ScanHistoryEntry['vehicleData'];
  osintData: ScanHistoryEntry['osintData'];
}): string {
  return JSON.stringify(entry, null, 2);
}
