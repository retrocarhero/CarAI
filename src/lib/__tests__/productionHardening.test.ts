import { describe, expect, it } from 'vitest';
import { formatUkVrm, isPlausibleUkVrm, normaliseVrm, parseBatchVrmInput } from '../vrm';
import { evaluateRedFlags } from '../redFlagEngine';
import { computeUnifiedVerdict } from '../vehicleVerdict';
import { getPlanCapabilities } from '../planAccess';
import { buildVehicleTimelineEvents } from '../../components/VehicleTimeline';
import type { DvlaVehicleRecord, DvsaMotHistoryRecord, ScanBatchItem } from '../../types/plateIntel';

function makeBaseItem(overrides?: Partial<ScanBatchItem>): ScanBatchItem {
  return {
    id: 'test-1',
    candidate: {
      id: 'cand-1',
      rawText: 'YN67 KXF',
      normalised: 'YN67KXF',
      formatted: 'YN67 KXF',
      confidence: 0.99,
      vehicleHint: 'Silver BMW',
      ambiguousChars: false,
      confirmed: true,
      source: 'manual',
    },
    stages: {
      ocr: 'success',
      vehicle: 'success',
      osint: 'success',
      salvage: 'idle',
      provenance: 'idle',
    },
    vehicleData: {
      vrm: 'YN67 KXF',
      normalisedVrm: 'YN67KXF',
      dvla: {
        registrationNumber: 'YN67KXF',
        make: 'BMW',
        colour: 'SILVER',
        fuelType: 'PETROL',
        engineCapacity: 1998,
        yearOfManufacture: 2017,
        monthOfFirstRegistration: '2017-09',
        taxStatus: 'Taxed',
        taxDueDate: '2027-09-01',
        motStatus: 'Valid',
        motExpiryDate: '2027-09-01',
        dateOfLastV5CIssued: '2022-05-01',
        markedForExport: false,
      },
      dvsa: {
        registration: 'YN67KXF',
        make: 'BMW',
        model: '320I',
        motTests: [
          {
            completedDate: '2026-09-01',
            testResult: 'PASSED',
            expiryDate: '2027-09-01',
            odometerValue: 52000,
            odometerUnit: 'MI',
            defects: [],
          },
          {
            completedDate: '2025-09-01',
            testResult: 'PASSED',
            expiryDate: '2026-09-01',
            odometerValue: 44000,
            odometerUnit: 'MI',
            defects: [],
          },
        ],
      },
      redFlags: [],
      errors: [],
      fetchedAt: '2026-12-16T00:00:00Z',
    },
    osintData: null,
    salvageData: null,
    salvageError: null,
    provenanceData: null,
    provenanceError: null,
    errors: [],
    startedAt: '2026-12-16T00:00:00Z',
    ...overrides,
  };
}

describe('UK VRM normalization, validation & batch parsing', () => {
  it('normalises and formats standard, prefix and cherished UK plates', () => {
    expect(normaliseVrm(' yn67 kxf ')).toBe('YN67KXF');
    expect(formatUkVrm('YN67KXF')).toBe('YN67 KXF');
    expect(formatUkVrm('R471VJB')).toBe('R471 VJB');
    expect(isPlausibleUkVrm('YN67KXF')).toBe(true);
    expect(isPlausibleUkVrm('A1')).toBe(true);
    expect(isPlausibleUkVrm('1')).toBe(false);
  });

  it('deduplicates and parses multi-line batch inputs cleanly', () => {
    const parsed = parseBatchVrmInput('YN67 KXF, r471vjb\nyn67kxf ; AB21 ABC');
    expect(parsed).toEqual(['YN67KXF', 'R471VJB', 'AB21ABC']);
  });
});

describe('Automated Red-Flag Engine', () => {
  it('flags odometer rollback as critical', () => {
    const dvla: DvlaVehicleRecord = {
      registrationNumber: 'BD15VTR',
      make: 'FORD',
      colour: 'SILVER',
      fuelType: 'DIESEL',
      yearOfManufacture: 2015,
      taxStatus: 'Taxed',
      motStatus: 'Valid',
      markedForExport: false,
    };
    const dvsa: DvsaMotHistoryRecord = {
      registration: 'BD15VTR',
      make: 'FORD',
      model: 'FOCUS',
      motTests: [
        {
          completedDate: '2026-05-01',
          testResult: 'PASSED',
          odometerValue: 61000,
          odometerUnit: 'MI',
          defects: [],
        },
        {
          completedDate: '2025-05-01',
          testResult: 'PASSED',
          odometerValue: 88000,
          odometerUnit: 'MI',
          defects: [],
        },
      ],
    };

    const flags = evaluateRedFlags(dvla, dvsa);
    expect(flags.some((f) => f.code === 'MILEAGE_DISCREPANCY' && f.severity === 'critical')).toBe(
      true,
    );
  });
});

describe('Unified Vehicle Verdict Engine (#11, #14)', () => {
  it('never reports clear when a data provider failed (partial failure integrity)', () => {
    const partialItem = makeBaseItem({
      stages: {
        ocr: 'success',
        vehicle: 'success',
        osint: 'success',
        salvage: 'idle',
        provenance: 'partial',
      },
      provenanceData: {
        success: true,
        vrm: 'YN67KXF',
        cached: false,
        provenance: null,
        valuation: {
          provider: 'Auto Trader',
          vehicleDesc: 'BMW 320i',
          mileageUsed: 52000,
          retailValuation: 12000,
          privateValuation: 10500,
          partExchangeValuation: 9200,
          tradeValuation: 8900,
        },
        errors: ['Experian AutoCheck: HTTP 503'],
      },
    });

    const verdict = computeUnifiedVerdict(partialItem);
    expect(verdict.level).toBe('incomplete');
    expect(verdict.headline).toContain('Partial check');
  });

  it('escalates immediately to critical when live Experian finance or stolen marker exists', () => {
    const stolenItem = makeBaseItem({
      stages: {
        ocr: 'success',
        vehicle: 'success',
        osint: 'success',
        salvage: 'success',
        provenance: 'success',
      },
      provenanceData: {
        success: true,
        vrm: 'YN67KXF',
        cached: false,
        sandboxMode: false,
        provenance: {
          dateLastUpdated: '2026-12-16',
          vin: 'WBA12345678901234',
          manufacturer: 'BMW',
          model: '320I',
          transmission: 'AUTO',
          gears: 8,
          seats: 5,
          registrationDate: '2017-09-01',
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
          currentColour: 'SILVER',
          originalColour: 'SILVER',
          colourChangesCount: 0,
          colourChanges: [],
          keeperChangesCount: 1,
          keeperChanges: [],
          v5cIssueDates: [],
          plateTransfersCount: 0,
          plateTransfers: [],
          financeCount: 1,
          financeItems: [
            {
              agreementNumber: 'HP-1',
              financeType: 'HIRE PURCHASE',
              financeCompany: 'BLACK HORSE',
              contactNumber: '0344',
              startDate: '2024-01-01',
              termMonths: 48,
              vehicleDesc: 'BMW 320I',
            },
          ],
          stolenCount: 0,
          stolenItems: [],
          writeOffCount: 0,
          writeOffItems: [],
          highRiskCount: 0,
          highRiskItems: [],
          previousSearchCount: 1,
        },
        valuation: null,
        errors: [],
      },
    });

    const verdict = computeUnifiedVerdict(stolenItem);
    expect(verdict.level).toBe('critical');
    expect(verdict.hasLiveProvenanceAlert).toBe(true);
    expect(verdict.headline).toContain('Active Finance');
  });

  it('ignores fictional sandbox alerts when computing live verdict', () => {
    const sandboxItem = makeBaseItem({
      salvageData: {
        success: true,
        vrm: 'AB21ABC',
        cached: false,
        salvageFound: true,
        sandboxMode: true,
        records: [
          {
            recordId: 1234567,
            lotDesc: 'CAT S - Repairable Structural',
            lotDate: '2020-01-01',
            mileage: 12345,
            location: 'York',
            primaryDamage: 'Slight Front Damage',
            secondaryDamage: null,
            externalImageUrls: [],
          },
        ],
      },
    });

    const verdict = computeUnifiedVerdict(sandboxItem);
    expect(verdict.hasLiveSalvageAlert).toBe(false);
    expect(verdict.level).toBe('clear');
  });
});

describe('Plan Access & Cost Protection (#1, #6, #26)', () => {
  it('blocks free live users from auto-firing paid One Auto APIs on real plates', () => {
    const freeLive = getPlanCapabilities('free', 'live');
    expect(freeLive.canAccessBuyerPass).toBe(false);
    expect(freeLive.canAccessTradePro).toBe(false);
    expect(freeLive.shouldAutoFetchPaidApis('R471VJB')).toBe(false);
    expect(freeLive.shouldAutoFetchPaidApis('AB21ABC')).toBe(true);
  });

  it('grants Buyer Pass access without Trade Pro B2B Radar access', () => {
    const buyerLive = getPlanCapabilities('buyer_pass', 'live');
    expect(buyerLive.canAccessBuyerPass).toBe(true);
    expect(buyerLive.canAccessTradePro).toBe(false);
  });

  it('grants full access on Trade Pro', () => {
    const tradeLive = getPlanCapabilities('trade_pro', 'live');
    expect(tradeLive.canAccessBuyerPass).toBe(true);
    expect(tradeLive.canAccessTradePro).toBe(true);
  });
});

describe('Chronological Vehicle Timeline Builder', () => {
  it('orders registration, V5C, and MOT events newest-first', () => {
    const item = makeBaseItem();
    const events = buildVehicleTimelineEvents(item);
    expect(events.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < events.length; i += 1) {
      expect(events[i - 1]!.dateIso >= events[i]!.dateIso).toBe(true);
    }
  });
});
