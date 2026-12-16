import type { DvlaVehicleRecord, DvsaMotHistoryRecord, MotTestRecord } from '../types/plateIntel';

export interface VehicleInsights {
  ulezStatus: 'Compliant' | 'Non-Compliant' | 'Check Required';
  ulezDetail: string;
  co2Band: string | null;
  taxDaysRemaining: number | null;
  motDaysRemaining: number | null;
  vehicleAgeLabel: string | null;
  keeperDurationLabel: string | null;
  motPassRatePct: number | null;
  motPassedCount: number;
  motFailedCount: number;
  totalAdvisories: number;
  totalSeriousDefects: number;
  avgAnnualMiles: number | null;
  mileageRating: 'Low' | 'Average' | 'High' | null;
  estimatedCurrentMiles: number | null;
}

function parseIsoDate(raw?: string): Date | null {
  if (!raw) return null;
  // Support YYYY-MM (DVLA monthOfFirstRegistration) and YYYY-MM-DD / full ISO
  const padded = /^\d{4}-\d{2}$/.test(raw) ? `${raw}-01T00:00:00Z` : raw.includes('T') ? raw : `${raw}T00:00:00Z`;
  const d = new Date(padded);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatDuration(from: Date, to: Date): string | null {
  const diffMs = to.getTime() - from.getTime();
  if (diffMs < 0) return null;
  const totalMonths = Math.floor(diffMs / (1000 * 60 * 60 * 24 * 30.4375));
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  if (years === 0) return `${Math.max(1, months)} mo${months === 1 ? '' : 's'}`;
  if (months === 0) return `${years} yr${years === 1 ? '' : 's'}`;
  return `${years} yr${years === 1 ? '' : 's'} ${months} mo${months === 1 ? '' : 's'}`;
}

function daysUntil(target: Date, now: Date): number {
  return Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

function toMiles(value: number, unit?: 'MI' | 'KM'): number {
  return unit === 'KM' ? Math.round(value * 0.621371) : value;
}

function computeCo2Band(co2?: number): string | null {
  if (typeof co2 !== 'number' || !Number.isFinite(co2)) return null;
  if (co2 === 0) return 'Band A (0 g/km)';
  if (co2 <= 50) return 'Band B (1–50)';
  if (co2 <= 75) return 'Band C (51–75)';
  if (co2 <= 90) return 'Band D (76–90)';
  if (co2 <= 100) return 'Band E (91–100)';
  if (co2 <= 110) return 'Band F (101–110)';
  if (co2 <= 130) return 'Band G (111–130)';
  if (co2 <= 150) return 'Band H (131–150)';
  if (co2 <= 170) return 'Band I (151–170)';
  if (co2 <= 190) return 'Band J (171–190)';
  if (co2 <= 225) return 'Band K (191–225)';
  if (co2 <= 255) return 'Band L (226–255)';
  return 'Band M (255+)';
}

function computeUlez(
  dvla: DvlaVehicleRecord | null,
  dvsa: DvsaMotHistoryRecord | null,
): { status: VehicleInsights['ulezStatus']; detail: string } {
  const fuel = (dvla?.fuelType ?? dvsa?.fuelType ?? '').toUpperCase();
  const euro = (dvla?.euroStatus ?? '').toUpperCase();
  const year =
    dvla?.yearOfManufacture ??
    (dvsa?.firstUsedDate ? Number.parseInt(dvsa.firstUsedDate.slice(0, 4), 10) : 0);

  if (fuel.includes('ELECTRIC')) {
    return { status: 'Compliant', detail: 'Zero-emission electric vehicle' };
  }

  const euroMatch = euro.match(/EURO\s*(\d)/);
  const euroNum = euroMatch?.[1] ? Number.parseInt(euroMatch[1], 10) : null;

  if (fuel.includes('DIESEL')) {
    if (euroNum !== null) {
      return euroNum >= 6
        ? { status: 'Compliant', detail: `Euro ${euroNum} Diesel meets ULEZ / CAZ` }
        : { status: 'Non-Compliant', detail: `Euro ${euroNum} Diesel (Euro 6 required for ULEZ)` };
    }
    if (year >= 2016) {
      return { status: 'Compliant', detail: `${year} Diesel (likely Euro 6)` };
    }
    if (year === 2015) {
      return {
        status: 'Check Required',
        detail: '2015 Diesel sits on the Euro 5/6 transition — verify Euro status on V5C',
      };
    }
    if (year > 0) {
      return { status: 'Non-Compliant', detail: `Pre-2015 Diesel typically fails ULEZ` };
    }
  }

  if (fuel.includes('PETROL') || fuel.includes('HYBRID')) {
    if (euroNum !== null) {
      return euroNum >= 4
        ? { status: 'Compliant', detail: `Euro ${euroNum} Petrol meets ULEZ / CAZ` }
        : { status: 'Non-Compliant', detail: `Euro ${euroNum} Petrol (Euro 4 required)` };
    }
    if (year >= 2006) {
      return { status: 'Compliant', detail: `${year} Petrol (Euro 4+ compliant)` };
    }
    if (year > 0) {
      return { status: 'Check Required', detail: 'Pre-2006 Petrol — verify NOx emissions on TfL' };
    }
  }

  return { status: 'Check Required', detail: 'Insufficient emissions metadata' };
}

export function computeVehicleInsights(
  dvla: DvlaVehicleRecord | null,
  dvsa: DvsaMotHistoryRecord | null,
  now: Date = new Date(),
): VehicleInsights {
  const ulez = computeUlez(dvla, dvsa);
  const co2Band = computeCo2Band(dvla?.co2Emissions);

  const taxDue = parseIsoDate(dvla?.taxDueDate);
  const taxDaysRemaining = taxDue ? daysUntil(taxDue, now) : null;

  const motTests = dvsa?.motTests ?? [];
  const latestPassExpiry = motTests.find((t) => t.testResult === 'PASSED' && t.expiryDate)?.expiryDate;
  const motExpiry = parseIsoDate(dvla?.motExpiryDate ?? latestPassExpiry);
  const motDaysRemaining = motExpiry ? daysUntil(motExpiry, now) : null;

  const firstRegDate = parseIsoDate(dvla?.monthOfFirstRegistration ?? dvsa?.firstUsedDate);
  const vehicleAgeLabel = firstRegDate ? formatDuration(firstRegDate, now) : null;

  const v5cDate = parseIsoDate(dvla?.dateOfLastV5CIssued);
  const keeperDurationLabel = v5cDate ? formatDuration(v5cDate, now) : null;

  const motPassedCount = motTests.filter((t) => t.testResult === 'PASSED').length;
  const motFailedCount = motTests.filter((t) => t.testResult === 'FAILED').length;
  const motPassRatePct =
    motTests.length > 0 ? Math.round((motPassedCount / motTests.length) * 100) : null;

  let totalAdvisories = 0;
  let totalSeriousDefects = 0;
  for (const test of motTests) {
    for (const d of test.defects) {
      if (d.type === 'ADVISORY' || d.type === 'MINOR') totalAdvisories += 1;
      if (d.type === 'MAJOR' || d.type === 'DANGEROUS') totalSeriousDefects += 1;
    }
  }

  // Mileage rate & estimated current mileage
  const readings = [...motTests]
    .filter(
      (t): t is MotTestRecord & { odometerValue: number } =>
        typeof t.odometerValue === 'number' && Number.isFinite(t.odometerValue),
    )
    .map((t) => ({
      date: parseIsoDate(t.completedDate),
      miles: toMiles(t.odometerValue, t.odometerUnit),
    }))
    .filter((r): r is { date: Date; miles: number } => r.date !== null)
    .sort((a, b) => a.date.getTime() - b.date.getTime());

  let avgAnnualMiles: number | null = null;
  let mileageRating: VehicleInsights['mileageRating'] = null;
  let estimatedCurrentMiles: number | null = null;

  const latest = readings[readings.length - 1];
  const earliest = readings[0];

  if (latest) {
    // Prefer span between first reg and latest MOT, or earliest MOT to latest MOT
    const startAnchor = firstRegDate ?? earliest?.date ?? null;
    const startMiles = firstRegDate ? 0 : earliest?.miles ?? 0;

    if (startAnchor) {
      const yearsSpan = (latest.date.getTime() - startAnchor.getTime()) / (1000 * 60 * 60 * 24 * 365.25);
      if (yearsSpan >= 0.5 && latest.miles >= startMiles) {
        avgAnnualMiles = Math.round((latest.miles - startMiles) / yearsSpan);
        mileageRating =
          avgAnnualMiles < 6000 ? 'Low' : avgAnnualMiles <= 11000 ? 'Average' : 'High';

        const yearsSinceLastMot = Math.max(
          0,
          (now.getTime() - latest.date.getTime()) / (1000 * 60 * 60 * 24 * 365.25),
        );
        estimatedCurrentMiles =
          Math.round((latest.miles + avgAnnualMiles * yearsSinceLastMot) / 100) * 100;
      }
    }
  }

  return {
    ulezStatus: ulez.status,
    ulezDetail: ulez.detail,
    co2Band,
    taxDaysRemaining,
    motDaysRemaining,
    vehicleAgeLabel,
    keeperDurationLabel,
    motPassRatePct,
    motPassedCount,
    motFailedCount,
    totalAdvisories,
    totalSeriousDefects,
    avgAnnualMiles,
    mileageRating,
    estimatedCurrentMiles,
  };
}
