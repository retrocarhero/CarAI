import { supabase } from './supabaseClient';
import { isMockModeAllowed, loadSavedApiMode } from './plateIntelApi';
import { normaliseVrm } from './vrm';
import type {
  ApiMode,
  VehicleProvenanceData,
  VehicleProvenanceResponse,
  VehicleValuationData,
} from '../types/plateIntel';

export type { VehicleProvenanceData, VehicleProvenanceResponse, VehicleValuationData };

function buildMockProvenance(vrm: string, currentMileage?: number): VehicleProvenanceResponse {
  const mileageUsed =
    typeof currentMileage === 'number' && currentMileage > 0 ? Math.round(currentMileage) : 48_200;

  if (vrm === 'YN67KXF') {
    const m3Mileage =
      typeof currentMileage === 'number' && currentMileage > 0 ? Math.round(currentMileage) : 46_820;
    return {
      success: true,
      vrm,
      cached: false,
      provenance: {
        dateLastUpdated: '2026-12-10',
        vin: 'WBS8M920905K18472',
        manufacturer: 'BMW',
        model: 'M3 COMPETITION',
        transmission: 'AUTOMATIC 7 GEARS (M DCT)',
        gears: 7,
        seats: 5,
        registrationDate: '2017-09-22',
        manufacturedYear: 2017,
        isScrapped: false,
        scrappedDate: null,
        certificateOfDestructionIssued: false,
        isExported: false,
        wasExported: false,
        exportedDate: null,
        isImported: false,
        importedDate: null,
        isNonEuImport: false,
        currentColour: 'BLUE',
        originalColour: 'BLUE',
        colourChangesCount: 0,
        colourChanges: [],
        keeperChangesCount: 3,
        keeperChanges: [{ previousKeepersCount: 3, lastKeeperChangeDate: '2026-10-08' }],
        v5cIssueDates: ['2026-10-08', '2022-05-14', '2019-11-03'],
        plateTransfersCount: 0,
        plateTransfers: [],
        financeCount: 0,
        financeItems: [],
        stolenCount: 0,
        stolenItems: [],
        writeOffCount: 0,
        writeOffItems: [],
        highRiskCount: 0,
        highRiskItems: [],
        previousSearchCount: 3,
      },
      valuation: {
        provider: 'Brego',
        vehicleDesc: 'BMW M3 3.0 BiTurbo Competition Saloon 4dr Petrol DCT (450 ps)',
        mileageUsed: m3Mileage,
        retailValuation: 36_495,
        privateValuation: 33_950,
        partExchangeValuation: 31_250,
        tradeValuation: 30_400,
      },
      errors: [],
      checkedAt: new Date().toISOString(),
    };
  }

  if (vrm === 'GX19PWO') {
    const rangerMileage =
      typeof currentMileage === 'number' && currentMileage > 0 ? Math.round(currentMileage) : 98_450;
    return {
      success: true,
      vrm,
      cached: false,
      provenance: {
        dateLastUpdated: '2026-12-10',
        vin: '6FPPXXMJ2PKA91024',
        manufacturer: 'FORD',
        model: 'RANGER WILDTRAK 3.2 TDCI',
        transmission: 'AUTOMATIC 6 GEARS',
        gears: 6,
        seats: 5,
        registrationDate: '2019-03-18',
        manufacturedYear: 2019,
        isScrapped: false,
        scrappedDate: null,
        certificateOfDestructionIssued: false,
        isExported: false,
        wasExported: false,
        exportedDate: null,
        isImported: false,
        importedDate: null,
        isNonEuImport: false,
        currentColour: 'ORANGE',
        originalColour: 'ORANGE',
        colourChangesCount: 0,
        colourChanges: [],
        keeperChangesCount: 2,
        keeperChanges: [{ previousKeepersCount: 2, lastKeeperChangeDate: '2023-06-11' }],
        v5cIssueDates: ['2023-06-11', '2019-03-18'],
        plateTransfersCount: 0,
        plateTransfers: [],
        financeCount: 0,
        financeItems: [],
        stolenCount: 0,
        stolenItems: [],
        writeOffCount: 0,
        writeOffItems: [],
        highRiskCount: 0,
        highRiskItems: [],
        previousSearchCount: 1,
      },
      valuation: {
        provider: 'Auto Trader',
        vehicleDesc: 'Ford Ranger 3.2 TDCi Wildtrak Double Cab Pickup Auto 4WD',
        mileageUsed: rangerMileage,
        retailValuation: 17_495,
        privateValuation: 15_450,
        partExchangeValuation: 13_800,
        tradeValuation: 13_200,
      },
      errors: [],
      checkedAt: new Date().toISOString(),
    };
  }

  if (vrm === 'BD15VTR') {
    return {
      success: true,
      vrm,
      cached: false,
      provenance: {
        dateLastUpdated: '2026-12-10',
        vin: 'WF0FXXWPMFGY12345',
        manufacturer: 'FORD',
        model: 'FOCUS TITANIUM TDCI',
        transmission: 'MANUAL 6 GEARS',
        gears: 6,
        seats: 5,
        registrationDate: '2015-05-14',
        manufacturedYear: 2015,
        isScrapped: false,
        scrappedDate: null,
        certificateOfDestructionIssued: false,
        isExported: false,
        wasExported: false,
        exportedDate: null,
        isImported: false,
        importedDate: null,
        isNonEuImport: false,
        currentColour: 'SILVER',
        originalColour: 'SILVER',
        colourChangesCount: 0,
        colourChanges: [],
        keeperChangesCount: 3,
        keeperChanges: [
          { previousKeepersCount: 3, lastKeeperChangeDate: '2024-02-19' },
        ],
        v5cIssueDates: ['2024-02-19', '2021-07-04', '2018-04-11'],
        plateTransfersCount: 1,
        plateTransfers: [
          {
            transferDate: '2021-06-28',
            previousVrm: 'S15 VTR',
            currentVrm: 'BD15 VTR',
            transferType: 'Cherished Retention',
          },
        ],
        financeCount: 1,
        financeItems: [
          {
            agreementNumber: 'HP-8849201',
            financeType: 'HIRE PURCHASE',
            financeCompany: 'BLACK HORSE FINANCE',
            contactNumber: '0344 824 8888',
            startDate: '2024-02-20',
            termMonths: 48,
            vehicleDesc: 'FORD FOCUS TITANIUM',
          },
        ],
        stolenCount: 0,
        stolenItems: [],
        writeOffCount: 1,
        writeOffItems: [
          {
            category: 'N',
            categoryDesc: 'Non-structural damage',
            vehicleStatus: 'RECOVERED - NON-STRUCTURAL DAMAGE',
            dateOfLoss: '2022-11-08',
            dateOfMiaftrEntry: '2022-11-14',
            causeOfDamage: 'Accident',
            damageLocations: ['Front Nearside', 'Bumper'],
            insurerName: 'ADMIRAL INSURANCE',
            theftIndicator: null,
          },
        ],
        highRiskCount: 0,
        highRiskItems: [],
        previousSearchCount: 4,
      },
      valuation: {
        provider: 'Auto Trader',
        vehicleDesc: 'Ford Focus 1.5 TDCi Titanium 5dr Manual',
        mileageUsed,
        retailValuation: 6_495,
        privateValuation: 5_650,
        partExchangeValuation: 4_750,
        tradeValuation: 4_450,
      },
      errors: [],
      checkedAt: new Date().toISOString(),
    };
  }

  return {
    success: true,
    vrm,
    cached: false,
    provenance: {
      dateLastUpdated: '2026-12-10',
      vin: 'WBA3A52020F456789',
      manufacturer: 'BMW',
      model: '320D M SPORT',
      transmission: 'AUTOMATIC 8 GEARS',
      gears: 8,
      seats: 5,
      registrationDate: '2017-09-22',
      manufacturedYear: 2017,
      isScrapped: false,
      scrappedDate: null,
      certificateOfDestructionIssued: false,
      isExported: false,
      wasExported: false,
      exportedDate: null,
      isImported: false,
      importedDate: null,
      isNonEuImport: false,
      currentColour: 'BLUE',
      originalColour: 'BLUE',
      colourChangesCount: 0,
      colourChanges: [],
      keeperChangesCount: 2,
      keeperChanges: [{ previousKeepersCount: 2, lastKeeperChangeDate: '2022-08-12' }],
      v5cIssueDates: ['2022-08-12', '2020-03-01'],
      plateTransfersCount: 0,
      plateTransfers: [],
      financeCount: 0,
      financeItems: [],
      stolenCount: 0,
      stolenItems: [],
      writeOffCount: 0,
      writeOffItems: [],
      highRiskCount: 0,
      highRiskItems: [],
      previousSearchCount: 2,
    },
    valuation: {
      provider: 'Auto Trader',
      vehicleDesc: 'BMW 3 Series 2.0 320d M Sport Auto',
      mileageUsed,
      retailValuation: 13_490,
      privateValuation: 12_100,
      partExchangeValuation: 10_650,
      tradeValuation: 10_100,
    },
    errors: [],
    checkedAt: new Date().toISOString(),
  };
}

/** Static fixture for the explicitly labelled public sample only; never performs a lookup. */
export function getSampleReportProvenance(currentMileage?: number): VehicleProvenanceResponse {
  return { ...buildMockProvenance('YN67KXF', currentMileage), isDemoData: true };
}

/**
 * Invokes the `vehicle-provenance` Supabase Edge Function to run One Auto API's
 * Experian AutoCheck (Finance, Stolen, Write-Off, Plate/Keeper/Colour history)
 * and Brego Valuation (or skips valuation when `vehicle-retail-enhanced` fetches
 * Brego's combined current + future valuation once).
 */
export async function fetchVehicleProvenance(
  vrm: string,
  currentMileage?: number,
  options?: {
    mode?: ApiMode;
    vin?: string;
    make?: string;
    yearOfManufacture?: number;
    forceLive?: boolean;
    skipValuation?: boolean;
  },
): Promise<VehicleProvenanceResponse> {
  const cleanVrm = normaliseVrm(vrm);
  if (!cleanVrm) {
    throw new Error('Provide a valid UK registration mark.');
  }

  const mode = options?.mode ?? loadSavedApiMode();
  if (mode === 'mock') {
    if (!isMockModeAllowed()) {
      throw new Error('Demo provenance data is disabled in production.');
    }
    await new Promise((r) => setTimeout(r, 320));
    return {
      ...buildMockProvenance(cleanVrm, currentMileage),
      isDemoData: true,
    };
  }

  if (!supabase) {
    throw new Error(
      'Live vehicle intelligence backend is not configured. Please try again later.',
    );
  }

  const { data, error } = await supabase.functions.invoke<VehicleProvenanceResponse>(
    'vehicle-provenance',
    {
      body: {
        vrm: cleanVrm,
        ...(typeof currentMileage === 'number' && currentMileage > 0
          ? { currentMileage: Math.round(currentMileage) }
          : {}),
        ...(options?.vin ? { vin: options.vin } : {}),
        ...(options?.make ? { make: options.make } : {}),
        ...(options?.yearOfManufacture ? { yearOfManufacture: options.yearOfManufacture } : {}),
        ...(options?.forceLive ? { forceLive: true } : {}),
        ...(options?.skipValuation ? { skipValuation: true } : {}),
      },
    },
  );

  if (error) {
    let statusCode: number | undefined;
    let detailMessage = error.message || 'Provenance & valuation lookup failed.';

    const errWithContext = error as {
      context?: { status?: number; text?: () => Promise<string> };
    };
    if (errWithContext.context) {
      statusCode = errWithContext.context.status;
      if (typeof errWithContext.context.text === 'function') {
        try {
          const rawBody = await errWithContext.context.text();
          if (rawBody) {
            try {
              const parsed = JSON.parse(rawBody) as { error?: string; message?: string };
              detailMessage = parsed.error || parsed.message || rawBody;
            } catch {
              detailMessage = rawBody;
            }
          }
        } catch {
          // Keep default error message
        }
      }
    }

    const prefix = statusCode ? `HTTP ${statusCode}: ` : '';
    throw new Error(`${prefix}${detailMessage}`);
  }

  if (!data) {
    throw new Error('Provenance Edge Function returned an empty response.');
  }

  if (!data.success) {
    throw new Error(data.error || 'Official provenance & valuation lookup failed.');
  }

  return data;
}
