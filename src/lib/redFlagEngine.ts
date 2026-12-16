import type {
  DvlaVehicleRecord,
  DvsaMotHistoryRecord,
  MotTestRecord,
  RedFlagAlert,
} from '../types/plateIntel';

const CORROSION_PATTERN =
  /\b(corrod|corrosion|rust|subframe|sill|chassis|structural|floor\s*pan|crossmember|suspension\s*mounting|integral\s*body)\b/i;

function toMiles(value: number, unit?: 'MI' | 'KM'): number {
  return unit === 'KM' ? Math.round(value * 0.621371) : value;
}

function parseIsoDate(raw?: string): Date | null {
  if (!raw) return null;
  const normalised = raw.includes('T') ? raw : `${raw}T00:00:00Z`;
  const parsed = new Date(normalised);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function daysBetween(earlier: Date, later: Date): number {
  const msPerDay = 1000 * 60 * 60 * 24;
  return Math.floor((later.getTime() - earlier.getTime()) / msPerDay);
}

/**
 * Automated Red-Flag & Anomaly Engine (SPEC.md Stage B.3):
 * - Mileage Discrepancy (odometer reading lower than an earlier MOT test)
 * - Recent Keeper / V5C Change (dateOfLastV5CIssued within last 90 days)
 * - Export Marker (markedForExport)
 * - SORN / Untaxed (taxStatus not Taxed)
 * - Expired MOT (motStatus not valid or motExpiryDate in past)
 * - Recurring Structural/Corrosion Advisories (across >= 2 MOT tests)
 */
export function evaluateRedFlags(
  dvla: DvlaVehicleRecord | null,
  dvsa: DvsaMotHistoryRecord | null,
  referenceDate: Date = new Date(),
): RedFlagAlert[] {
  const flags: RedFlagAlert[] = [];

  // 1. Mileage Discrepancy
  if (dvsa && dvsa.motTests.length >= 2) {
    const chronological = [...dvsa.motTests]
      .filter((t): t is MotTestRecord & { odometerValue: number } =>
        typeof t.odometerValue === 'number' && Number.isFinite(t.odometerValue),
      )
      .sort((a, b) => {
        const da = parseIsoDate(a.completedDate)?.getTime() ?? 0;
        const db = parseIsoDate(b.completedDate)?.getTime() ?? 0;
        return da - db;
      });

    let maxMilesSoFar = -1;
    let maxDateSoFar = '';
    let worstDrop = 0;
    let dropSummary = '';

    for (const test of chronological) {
      const miles = toMiles(test.odometerValue, test.odometerUnit);
      if (maxMilesSoFar >= 0 && miles < maxMilesSoFar) {
        const drop = maxMilesSoFar - miles;
        if (drop > worstDrop) {
          worstDrop = drop;
          const earlierDate = maxDateSoFar.slice(0, 10);
          const currentDate = test.completedDate.slice(0, 10);
          dropSummary = `Odometer dropped from ${maxMilesSoFar.toLocaleString()} mi (${earlierDate}) to ${miles.toLocaleString()} mi (${currentDate}) — a reduction of ${drop.toLocaleString()} miles.`;
        }
      } else if (miles > maxMilesSoFar) {
        maxMilesSoFar = miles;
        maxDateSoFar = test.completedDate;
      }
    }

    if (worstDrop > 0) {
      flags.push({
        id: 'flag-mileage-discrepancy',
        code: 'MILEAGE_DISCREPANCY',
        severity: 'critical',
        title: 'Mileage Discrepancy Detected',
        detail: dropSummary,
        metric: `-${worstDrop.toLocaleString()} mi`,
      });
    }
  }

  // 2. Recent Keeper / V5C Change (within 90 days)
  if (dvla?.dateOfLastV5CIssued) {
    const v5cDate = parseIsoDate(dvla.dateOfLastV5CIssued);
    if (v5cDate) {
      const ageDays = daysBetween(v5cDate, referenceDate);
      if (ageDays >= 0 && ageDays <= 90) {
        flags.push({
          id: 'flag-recent-v5c',
          code: 'RECENT_V5C_CHANGE',
          severity: 'warning',
          title: 'Recent Keeper / V5C Change',
          detail: `Latest V5C logbook was issued on ${dvla.dateOfLastV5CIssued} (${ageDays} days ago), indicating a recent keeper transfer, plate swap, or replacement logbook.`,
          metric: `${ageDays}d ago`,
        });
      }
    }
  }

  // 3. Export Marker
  if (dvla?.markedForExport) {
    flags.push({
      id: 'flag-export-marker',
      code: 'EXPORT_MARKER',
      severity: 'critical',
      title: 'Marked for Export',
      detail: 'DVLA records indicate this vehicle has a permanent export marker applied.',
      metric: 'EXPORT',
    });
  }

  // 4. SORN / Untaxed
  if (dvla?.taxStatus && dvla.taxStatus.toLowerCase() !== 'taxed') {
    const isSorn = dvla.taxStatus.toUpperCase() === 'SORN';
    flags.push({
      id: 'flag-tax-status',
      code: 'UNTAXED_OR_SORN',
      severity: isSorn ? 'warning' : 'critical',
      title: isSorn ? 'Vehicle Declared SORN' : `Tax Status: ${dvla.taxStatus}`,
      detail: isSorn
        ? 'Vehicle is declared off-road (Statutory Off Road Notification) and cannot be driven on public roads except to a pre-booked MOT.'
        : `DVLA reports tax status "${dvla.taxStatus}"${dvla.taxDueDate ? ` (due date ${dvla.taxDueDate})` : ''}.`,
      metric: dvla.taxStatus.toUpperCase(),
    });
  }

  // 5. Expired MOT
  if (dvla) {
    const expiryDate = parseIsoDate(dvla.motExpiryDate);
    const isExpiredByDate = expiryDate ? expiryDate.getTime() < referenceDate.getTime() : false;
    const isNotValidStatus = dvla.motStatus.toLowerCase() === 'not valid';

    if (isNotValidStatus || isExpiredByDate) {
      flags.push({
        id: 'flag-expired-mot',
        code: 'EXPIRED_MOT',
        severity: 'critical',
        title: 'Expired / Invalid MOT',
        detail: dvla.motExpiryDate
          ? `MOT expired on ${dvla.motExpiryDate}. Vehicle must not be driven on public roads without a valid MOT certificate.`
          : `DVLA reports MOT status "${dvla.motStatus}".`,
        metric: dvla.motExpiryDate ?? 'EXPIRED',
      });
    }
  }

  // 6. Recurring Structural / Corrosion Advisories
  if (dvsa && dvsa.motTests.length > 0) {
    const testsWithCorrosion = dvsa.motTests.filter((test) =>
      test.defects.some((defect) => CORROSION_PATTERN.test(defect.text)),
    );

    if (testsWithCorrosion.length >= 2) {
      const sampleItems = testsWithCorrosion
        .flatMap((t) => t.defects)
        .filter((d) => CORROSION_PATTERN.test(d.text))
        .slice(0, 2)
        .map((d) => `"${d.text}"`)
        .join('; ');

      flags.push({
        id: 'flag-recurring-corrosion',
        code: 'RECURRING_CORROSION',
        severity: 'warning',
        title: 'Recurring Structural / Corrosion Advisories',
        detail: `Corrosion or structural items recorded across ${testsWithCorrosion.length} separate MOT tests. Examples: ${sampleItems}.`,
        metric: `${testsWithCorrosion.length} MOTs`,
      });
    }
  }

  return flags;
}
