import { supabase } from './supabaseClient';
import { isMockModeAllowed, loadSavedApiMode } from './plateIntelApi';
import { normaliseVrm } from './vrm';
import type {
  ApiMode,
  ManufacturerServiceHistoryData,
  RetailEnhancedResponse,
  SalvageCheckResponse,
  VehicleProvenanceResponse,
} from '../types/plateIntel';

/**
 * Realistic, explicitly-labelled ILLUSTRATIVE demonstration fixture for `/sample-report`
 * (`2017 BMW M3 Competition — YN67 KXF`). Clearly carries `isDemoData: true` so it can
 * never be confused with live supplier data or persisted into customer `user_reports`.
 */
export function buildDemoRetailEnhanced(vrm = 'YN67KXF'): RetailEnhancedResponse {
  const clean = normaliseVrm(vrm) || 'YN67KXF';
  return {
    success: true,
    vrm: clean,
    cached: false,
    isDemoData: true,
    isElectricVehicle: false,
    solifiIdsCode: 'BMW-F80-M3-COMP-DCT-2017',
    independentMileage: [
      { date: '2019-09-14', mileage: 11_420, source: 'Independent Finance / Fleet Registry', subSource: 'NMR Observation' },
      { date: '2021-06-02', mileage: 22_890, source: 'Dealer Workshop Entry', subSource: 'NMR Observation' },
      { date: '2022-05-08', mileage: 28_410, source: 'Retail Listing Archive', subSource: 'NMR Observation' },
      { date: '2024-04-19', mileage: 38_105, source: 'Specialist Service Log', subSource: 'NMR Observation' },
      { date: '2025-10-12', mileage: 44_910, source: 'Auction Inspection', subSource: 'NMR Observation' },
    ],
    taxiHistory: {
      isPossibleTaxi: false,
      reason: null,
      records: [],
    },
    recalls: {
      recallStatus: '1 Manufacturer Safety Recall Recorded',
      source: 'Combined DVSA + SMMT Register',
      checkedAt: '2026-12-10T10:15:00Z',
      manufacturerRecallUrl: 'https://www.bmw.co.uk/en/footer/quick-links/bmw-vehicle-recalls.html',
      recallCount: 1,
      recalls: [
        {
          description:
            'Campaign 0032420300 (Illustrative): Driver airbag inflator housing inspection / replacement — confirm completion certificate with BMW main dealer before purchase.',
        },
      ],
    },
    serviceHistory: {
      jobId: 'demo-oem-job-yn67kxf',
      status: 'completed',
      vin: 'WBS8M920905K18472',
      note: 'Illustrative OEM digital service history demonstration record.',
      events: [
        {
          date: '2025-09-18',
          mileage: 44_320,
          mileageUnit: 'MI',
          provider: 'Sytner BMW High Wycombe (Authorised)',
          serviceType: 'Major Service + Brake Fluid & Diff Oil',
          actions: ['Engine oil & microfilter', 'Spark plugs replaced', 'Brake fluid flush', 'Rear differential oil'],
        },
        {
          date: '2023-10-04',
          mileage: 34_880,
          mileageUnit: 'MI',
          provider: 'Sytner BMW High Wycombe (Authorised)',
          serviceType: 'Interim Oil Service + Vehicle Check',
          actions: ['Engine oil & filter', 'Vehicle health check', 'Air filter element'],
        },
        {
          date: '2021-10-12',
          mileage: 24_650,
          mileageUnit: 'MI',
          provider: 'Dick Lovett BMW Bristol (Authorised)',
          serviceType: 'Major Service + Brake Fluid',
          actions: ['Engine oil & filter', 'Spark plugs', 'Microfilter', 'Brake fluid'],
        },
        {
          date: '2019-09-25',
          mileage: 11_780,
          mileageUnit: 'MI',
          provider: 'Dick Lovett BMW Bristol (Authorised)',
          serviceType: 'First Scheduled Oil Service',
          actions: ['Engine oil & filter', 'Microfilter'],
        },
        {
          date: '2017-11-16',
          mileage: 1_215,
          mileageUnit: 'MI',
          provider: 'Dick Lovett BMW Bristol (Authorised)',
          serviceType: 'M Running-In Service (1,200 Mile)',
          actions: ['Running-in engine oil', 'Rear differential oil', 'M DCT inspection'],
        },
      ],
    },
    historicalAdverts: [
      {
        firstSeenDate: '2026-09-20',
        lastSeenDate: '2026-10-06',
        priceGbp: 34_750,
        mileage: 46_400,
        sellerName: 'Enthusiast Online Auction (Illustrative)',
        dealerType: 'Auction',
        advertText:
          '2017 BMW M3 Competition (F80) in Silverstone Blue II metallic with Black Merino leather, Head-Up Display, Harman Kardon, and documented running-in service. Single-piece crank hub invoice noted in history file.',
        imageUrls: ['/images/m3-inspection-bay.jpg'],
        vrm: clean,
      },
      {
        firstSeenDate: '2022-04-28',
        lastSeenDate: '2022-05-12',
        priceGbp: 42_995,
        mileage: 28_410,
        sellerName: 'Thames Valley Performance Cars (Illustrative)',
        dealerType: 'Independent Specialist',
        advertText:
          'F80 M3 Competition Package DCT. Full BMW main dealer history from new including vital 1,200-mile running-in service. 20" Style 666M alloys, carbon roof, adaptive M suspension.',
        imageUrls: ['/images/m3-inspection-bay.jpg'],
        vrm: clean,
      },
      {
        firstSeenDate: '2019-10-18',
        lastSeenDate: '2019-11-01',
        priceGbp: 47_450,
        mileage: 12_150,
        sellerName: 'Dick Lovett BMW Approved Used (Illustrative)',
        dealerType: 'Franchise Main Dealer',
        advertText:
          'BMW Approved Used M3 Competition Saloon with 12-month BMW warranty. One private keeper from new, unmarked 666M forged wheels.',
        imageUrls: ['/images/m3-inspection-bay.jpg'],
        vrm: clean,
      },
    ],
    bregoValuations: {
      derivativeId: 'BRG-BMW-M3-COMP-F80-2017',
      vehicleDesc: 'BMW M3 3.0 BiTurbo Competition Saloon 4dr Petrol DCT (450 ps)',
      vehicleType: 'Car',
      vin: 'WBS8M920905K18472',
      currentMileage: 46_820,
      milesPerAnnum: 8_000,
      current: {
        version: 'Current',
        mileage: 46_820,
        retailLow: 34_200,
        retailAverage: 36_495,
        retailHigh: 38_950,
        tradeLow: 28_900,
        tradeAverage: 30_400,
        tradeHigh: 31_950,
      },
      forecastPoints: [
        {
          version: 'Now',
          mileage: 46_820,
          retailLow: 34_200,
          retailAverage: 36_495,
          retailHigh: 38_950,
          tradeLow: 28_900,
          tradeAverage: 30_400,
          tradeHigh: 31_950,
        },
        {
          version: '+12m',
          mileage: 54_820,
          retailLow: 31_600,
          retailAverage: 33_850,
          retailHigh: 36_200,
          tradeLow: 26_700,
          tradeAverage: 28_150,
          tradeHigh: 29_600,
        },
        {
          version: '+24m',
          mileage: 62_820,
          retailLow: 29_300,
          retailAverage: 31_450,
          retailHigh: 33_700,
          tradeLow: 24_800,
          tradeAverage: 26_200,
          tradeHigh: 27_650,
        },
        {
          version: '+36m',
          mileage: 70_820,
          retailLow: 27_400,
          retailAverage: 29_500,
          retailHigh: 31_650,
          tradeLow: 23_150,
          tradeAverage: 24_500,
          tradeHigh: 25_900,
        },
      ],
    },
    desirability: [
      {
        region: 'National (UK)',
        desirabilityRating: 84,
        desirabilityRatingLastMonth: 81,
        averageAdvertDays: 24,
        advertQty: 42,
        weeklyAdvertQtyChange: -3,
        averageAdvertPriceChange: 150,
        minAdvertPrice: 31_990,
        maxAdvertPrice: 41_995,
        minAdvertMileage: 21_500,
        maxAdvertMileage: 74_200,
      },
      {
        region: 'South East',
        desirabilityRating: 88,
        desirabilityRatingLastMonth: 85,
        averageAdvertDays: 19,
        advertQty: 14,
        weeklyAdvertQtyChange: -2,
        averageAdvertPriceChange: 250,
        minAdvertPrice: 33_995,
        maxAdvertPrice: 41_995,
        minAdvertMileage: 24_100,
        maxAdvertMileage: 62_000,
      },
    ],
    comparables: [
      {
        advertId: 'demo-comp-1',
        vrm: null,
        heading: '2017 BMW M3 3.0 BiTurbo Competition DCT 4dr',
        priceGbp: 35_995,
        priceChangePct: -1.4,
        mileage: 48_900,
        distanceMiles: 28,
        daysOnMarket: 18,
        colour: 'Yas Marina Blue',
        sellerType: 'Dealer',
        sellerName: 'Performance Specialist Surrey (Illustrative)',
        city: 'Guildford',
        url: null,
        imageUrl: null,
        year: 2017,
        transmission: 'Automatic',
        fuelType: 'Petrol',
      },
      {
        advertId: 'demo-comp-2',
        vrm: null,
        heading: '2017 BMW M3 Competition Pack Saloon M DCT',
        priceGbp: 37_450,
        priceChangePct: 0,
        mileage: 41_200,
        distanceMiles: 44,
        daysOnMarket: 11,
        colour: 'Mineral Grey',
        sellerType: 'Dealer',
        sellerName: 'Midlands Prestige Motors (Illustrative)',
        city: 'Solihull',
        url: null,
        imageUrl: null,
        year: 2017,
        transmission: 'Automatic',
        fuelType: 'Petrol',
      },
      {
        advertId: 'demo-comp-3',
        vrm: null,
        heading: '2018 BMW M3 3.0 BiTurbo Competition DCT',
        priceGbp: 38_750,
        priceChangePct: -2.1,
        mileage: 37_600,
        distanceMiles: 61,
        daysOnMarket: 29,
        colour: 'Silverstone Blue',
        sellerType: 'Franchise',
        sellerName: 'Approved Performance Centre (Illustrative)',
        city: 'Reading',
        url: null,
        imageUrl: null,
        year: 2018,
        transmission: 'Automatic',
        fuelType: 'Petrol',
      },
      {
        advertId: 'demo-comp-4',
        vrm: null,
        heading: '2017 BMW M3 Competition DCT (Higher Mileage)',
        priceGbp: 32_950,
        priceChangePct: -3.0,
        mileage: 64_100,
        distanceMiles: 76,
        daysOnMarket: 34,
        colour: 'Alpine White',
        sellerType: 'Dealer',
        sellerName: 'Northern Sports & Prestige (Illustrative)',
        city: 'Leeds',
        url: null,
        imageUrl: null,
        year: 2017,
        transmission: 'Automatic',
        fuelType: 'Petrol',
      },
    ],
    technicalSpec: {
      idsCode: 'BMW-F80-M3-COMP-DCT-2017',
      vehicleDesc: 'BMW M3 3.0 BiTurbo Competition Saloon 4dr Petrol DCT (450 ps)',
      trimLevel: 'Competition Package',
      bodyType: '4 Door Saloon',
      fuelType: 'Petrol',
      transmission: '7-Speed M Double-Clutch (DCT)',
      drivetrain: 'Rear Wheel Drive',
      doors: 4,
      seats: 5,
      gears: 7,
      insuranceGroup1To50: '43E',
      topSpeedMph: 155,
      zeroTo60Mph: 4.0,
      powerBhp: 444,
      powerPs: 450,
      torqueNm: 550,
      engineCapacityCc: 2979,
      cylinders: 6,
      fuelDelivery: 'Twin-Turbo Direct Injection',
      emissionClass: 'Euro 6',
      co2Gkm: 194,
      wltpCombinedMpg: 28.5,
      nedcCombinedMpg: 34.0,
      fuelCapacityLitres: 60,
      lengthMm: 4671,
      widthMm: 1877,
      heightMm: 1424,
      wheelbaseMm: 2812,
      kerbWeightKg: 1560,
      grossWeightKg: 2100,
      bootspaceLitres: 480,
      maxBrakedTowingKg: null,
      evBatteryKwh: null,
      evUsableBatteryKwh: null,
      evRangeMiles: null,
    },
    standardEquipment: [
      { category: 'Performance & Chassis', description: 'Adaptive M Suspension (Competition-tuned)', genericDescription: 'Adaptive suspension', status: 'Standard' },
      { category: 'Performance & Chassis', description: 'Active M Differential', genericDescription: 'Limited slip differential', status: 'Standard' },
      { category: 'Performance & Chassis', description: '20" Forged M Star-Spoke Style 666M Alloys', genericDescription: '20-inch alloy wheels', status: 'Standard' },
      { category: 'Performance & Chassis', description: 'M Sports Exhaust with Black Chrome Tailpipes', genericDescription: 'Sports exhaust', status: 'Standard' },
      { category: 'Exterior', description: 'Carbon-Fibre Reinforced Plastic (CFRP) Roof', genericDescription: 'Carbon roof', status: 'Standard' },
      { category: 'Exterior', description: 'High-Gloss Shadowline Exterior Trim', genericDescription: 'Black exterior trim', status: 'Standard' },
      { category: 'Interior & Comfort', description: 'Lightweight M Sports Seats with Merino Leather', genericDescription: 'Sports leather seats', status: 'Standard' },
      { category: 'Interior & Comfort', description: 'Dual-Zone Automatic Air Conditioning', genericDescription: 'Climate control', status: 'Standard' },
      { category: 'Technology & Safety', description: 'BMW Professional Navigation (8.8" Display)', genericDescription: 'Satellite navigation', status: 'Standard' },
      { category: 'Technology & Safety', description: 'Front & Rear Park Distance Control (PDC)', genericDescription: 'Parking sensors', status: 'Standard' },
      { category: 'Technology & Safety', description: 'Cruise Control with Braking Function', genericDescription: 'Cruise control', status: 'Standard' },
      { category: 'Technology & Safety', description: 'Tyre Pressure Monitoring System (TPMS)', genericDescription: 'TPMS', status: 'Standard' },
    ],
    serviceSchedule: {
      oilCapacityLitres: 6.5,
      coolantCapacityLitres: 10.2,
      gearboxCapacityLitres: 7.4,
      isVariableServicing: true,
      intervals: [
        { name: 'Engine Oil & Microfilter (CBS)', intervalMiles: 12_000, intervalMonths: 24 },
        { name: 'Brake Fluid Renewal', intervalMiles: null, intervalMonths: 24 },
        { name: 'Spark Plugs & Air Filter', intervalMiles: 24_000, intervalMonths: 48 },
      ],
      scheduleSteps: [
        { miles: 12_000, months: 24, partsCostExVatGbp: 185, labourHours: 1.4, labourCostExVatGbp: 168 },
        { miles: 24_000, months: 48, partsCostExVatGbp: 410, labourHours: 2.8, labourCostExVatGbp: 336 },
        { miles: 36_000, months: 72, partsCostExVatGbp: 210, labourHours: 1.5, labourCostExVatGbp: 180 },
        { miles: 48_000, months: 96, partsCostExVatGbp: 465, labourHours: 3.1, labourCostExVatGbp: 372 },
      ],
    },
    smrBudget: {
      termMonths: 36,
      milesPerAnnum: 8_000,
      servicingGbp: 1_290,
      repairsGbp: 1_860,
      tyresGbp: 1_140,
      motGbp: 165,
      inspectionGbp: 240,
      totalBudgetGbp: 4_695,
      pencePerMile: 19.6,
      isInterpolated: false,
      isExtrapolated: false,
    },
    fuelCost: {
      milesPerAnnum: 8_000,
      pencePerMile: 23.4,
      annualFuelCostGbp: 1_872,
    },
    predictedLifespan: {
      yearsLeftPrediction: 8.6,
      predictionText: 'Estimated 8.6 remaining years on UK roads based on age, mileage, and MOT profile.',
      oneYearSurvivalPct: 97.4,
    },
    annualRoadTax: {
      firstYearRflGbp: 1_240,
      annualRflGbp: 195,
      annualRflPremiumGbp: 620,
      isPremiumSupplementApplicable: false,
      co2Gkm: 194,
    },
    streamStatuses: {
      experian_autocheck: 'verified_clear',
      salvageguide: 'verified_clear',
      experian_mileage: 'verified_clear',
      taxi_history: 'verified_clear',
      combined_recalls: 'verified_adverse',
      oe_service_history: 'verified_clear',
      cazana_previous_adverts: 'verified_clear',
      brego_valuations: 'verified_clear',
      brego_desirability: 'verified_clear',
      marketcheck_comparables: 'verified_clear',
      solifi_ids_code: 'verified_clear',
      solifi_technical_data: 'verified_clear',
      solifi_standard_equipment: 'verified_clear',
      solifi_service_schedule: 'verified_clear',
      solifi_smr_budget: 'verified_clear',
      solifi_ppm_fuel_cost: 'verified_clear',
      autopredict_lifespan: 'verified_clear',
      oneauto_vehicle_tax: 'verified_clear',
      dvla_dvsa_direct: 'verified_clear',
    },
    errors: [],
    checkedAt: '2026-12-10T10:15:00Z',
  };
}

/**
 * Fetches the B2C enhanced One Auto API data bundle via `vehicle-retail-enhanced`.
 * Never falls back to mock data in production live mode.
 */
export async function fetchRetailEnhancedReport(
  vrm: string,
  options?: {
    mode?: ApiMode;
    vin?: string;
    make?: string;
    yearOfManufacture?: number;
    fuelType?: string;
    firstRegistrationDate?: string;
    currentMileage?: number;
    milesPerAnnum?: number;
    postcode?: string;
    forceLive?: boolean;
    requestId?: string;
  },
): Promise<RetailEnhancedResponse> {
  const cleanVrm = normaliseVrm(vrm);
  if (!cleanVrm) throw new Error('Provide a valid UK registration mark.');

  const mode = options?.mode ?? loadSavedApiMode();
  if (mode === 'mock') {
    if (!isMockModeAllowed()) {
      throw new Error('Demo retail intelligence data is disabled in production.');
    }
    await new Promise((r) => setTimeout(r, 240));
    return buildDemoRetailEnhanced(cleanVrm);
  }

  if (!supabase) {
    throw new Error('Live vehicle intelligence backend is not configured.');
  }

  const { data, error } = await supabase.functions.invoke<RetailEnhancedResponse & { error?: string }>(
    'vehicle-retail-enhanced',
    {
      body: {
        action: 'fetch',
        vrm: cleanVrm,
        ...(options?.vin ? { vin: options.vin } : {}),
        ...(options?.make ? { make: options.make } : {}),
        ...(options?.yearOfManufacture ? { yearOfManufacture: options.yearOfManufacture } : {}),
        ...(options?.fuelType ? { fuelType: options.fuelType } : {}),
        ...(options?.firstRegistrationDate ? { firstRegistrationDate: options.firstRegistrationDate } : {}),
        ...(typeof options?.currentMileage === 'number' && options.currentMileage > 0
          ? { currentMileage: Math.round(options.currentMileage) }
          : {}),
        ...(typeof options?.milesPerAnnum === 'number' && options.milesPerAnnum >= 1000
          ? { milesPerAnnum: Math.round(options.milesPerAnnum) }
          : {}),
        ...(options?.postcode ? { postcode: options.postcode } : {}),
        ...(options?.forceLive ? { forceLive: true } : {}),
        ...(options?.requestId ? { requestId: options.requestId } : {}),
      },
    },
  );

  if (error) {
    let msg = error.message || 'Enhanced retail intelligence lookup failed.';
    const ctx = (error as { context?: { text?: () => Promise<string> } }).context;
    if (ctx?.text) {
      try {
        const parsed = JSON.parse(await ctx.text()) as { error?: string };
        if (parsed.error) msg = parsed.error;
      } catch {
        // keep default
      }
    }
    throw new Error(msg);
  }

  if (!data || !data.success) {
    throw new Error(data?.error || 'Enhanced retail intelligence lookup returned no data.');
  }

  return data;
}

/**
 * Polls the async Manufacturer Digital Service History job status (zero One Auto charges!).
 */
export async function pollRetailServiceHistory(
  vrm: string,
): Promise<ManufacturerServiceHistoryData | null> {
  const cleanVrm = normaliseVrm(vrm);
  if (!supabase || !cleanVrm) return null;
  try {
    const { data, error } = await supabase.functions.invoke<{
      success?: boolean;
      serviceHistory?: ManufacturerServiceHistoryData;
    }>('vehicle-retail-enhanced', {
      body: { action: 'poll_service_history', vrm: cleanVrm },
    });
    if (error || !data?.success) return null;
    return data.serviceHistory ?? null;
  } catch {
    return null;
  }
}

/**
 * Serialises verified supplier records into a compact, factual context block
 * passed to Gemini AI (`vehicle-osint`) so AI buying advice integrates every
 * retrieved stream without inventing unavailable or pending checks.
 */
export function buildEnhancedAiContextSummary(params: {
  provenance?: VehicleProvenanceResponse | null;
  salvage?: SalvageCheckResponse | null;
  enhanced?: RetailEnhancedResponse | null;
}): string {
  const lines: string[] = [];

  const prov = params.provenance?.provenance;
  if (prov) {
    lines.push(
      `Experian AutoCheck: finance=${prov.financeCount}, stolen=${prov.stolenCount}, writeOffs=${prov.writeOffCount}, highRisk=${prov.highRiskCount}, scrapped=${prov.isScrapped}, keepers=${prov.keeperChangesCount}, plateChanges=${prov.plateTransfersCount}, colourChanges=${prov.colourChangesCount}.`,
    );
  } else {
    lines.push('Experian AutoCheck: UNAVAILABLE / NOT CONFIRMED — do NOT assume clear.');
  }

  if (params.salvage) {
    lines.push(
      params.salvage.salvageFound
        ? `SalvageGuide: ADVERSE — ${params.salvage.records.length} salvage auction record(s) found.`
        : params.salvage.checkStatus === 'verified_clear'
          ? 'SalvageGuide: No salvage auction lots recorded.'
          : `SalvageGuide: Status ${params.salvage.checkStatus ?? 'unconfirmed'} — do NOT assume clear.`,
    );
  }

  const enh = params.enhanced;
  if (!enh) return lines.join('\n');

  if (enh.taxiHistory) {
    lines.push(
      enh.taxiHistory.isPossibleTaxi
        ? `Taxi History: ADVERSE — ${enh.taxiHistory.records.length} taxi/private hire record(s).`
        : 'Taxi History: No taxi/private hire licensing records found.',
    );
  } else {
    lines.push(`Taxi History: ${enh.streamStatuses.taxi_history ?? 'unavailable'}.`);
  }

  if (enh.recalls) {
    lines.push(
      enh.recalls.recallCount > 0
        ? `Recalls (DVSA+SMMT): ${enh.recalls.recallCount} recall(s) recorded — ${enh.recalls.recalls.map((r) => r.description).join('; ')}.`
        : 'Recalls (DVSA+SMMT): No open manufacturer recalls recorded.',
    );
  } else {
    lines.push(`Recalls: ${enh.streamStatuses.combined_recalls ?? 'unavailable'}.`);
  }

  if (enh.serviceHistory) {
    if (enh.serviceHistory.status === 'completed' && enh.serviceHistory.events.length > 0) {
      const latest = enh.serviceHistory.events[0]!;
      lines.push(
        `OEM Digital Service History: ${enh.serviceHistory.events.length} verified manufacturer service event(s); latest on ${latest.date} at ${latest.mileage ?? 'unknown'} mi (${latest.serviceType ?? 'service'}).`,
      );
    } else {
      lines.push(
        `OEM Digital Service History: ${enh.serviceHistory.status} (${enh.serviceHistory.note ?? 'not confirmed'}).`,
      );
    }
  }

  if (enh.independentMileage.length > 0) {
    lines.push(
      `Independent Mileage Registry: ${enh.independentMileage.length} observations ranging ${enh.independentMileage[0]!.mileage.toLocaleString()} to ${enh.independentMileage[enh.independentMileage.length - 1]!.mileage.toLocaleString()} mi.`,
    );
  }

  if (enh.historicalAdverts.length > 0) {
    const adSummary = enh.historicalAdverts
      .slice(0, 3)
      .map(
        (a) =>
          `${a.lastSeenDate ?? a.firstSeenDate ?? 'undated'}: ${a.priceGbp ? `£${a.priceGbp.toLocaleString()}` : 'n/a'} at ${a.mileage ? `${a.mileage.toLocaleString()} mi` : 'n/a'} (${a.dealerType ?? 'seller'})`,
      )
      .join(' | ');
    lines.push(`Cazana Historical Adverts (${enh.historicalAdverts.length}): ${adSummary}.`);
  }

  if (enh.bregoValuations?.current) {
    const c = enh.bregoValuations.current;
    const fLast = enh.bregoValuations.forecastPoints[enh.bregoValuations.forecastPoints.length - 1];
    lines.push(
      `Brego Valuations (${enh.bregoValuations.currentMileage.toLocaleString()} mi): Retail avg £${c.retailAverage?.toLocaleString() ?? 'n/a'} (range £${c.retailLow?.toLocaleString() ?? 'n/a'}-£${c.retailHigh?.toLocaleString() ?? 'n/a'}), Trade avg £${c.tradeAverage?.toLocaleString() ?? 'n/a'}${fLast && fLast !== c ? `; ${fLast.version} forecast retail avg £${fLast.retailAverage?.toLocaleString() ?? 'n/a'}` : ''}.`,
    );
  }

  if (enh.desirability[0]) {
    const d = enh.desirability[0];
    lines.push(
      `Brego Market Demand (${d.region}): Desirability ${d.desirabilityRating ?? 'n/a'}/100, avg ${d.averageAdvertDays ?? 'n/a'} days to sell, ${d.advertQty ?? 'n/a'} active adverts.`,
    );
  }

  if (enh.comparables.length > 0) {
    const prices = enh.comparables.map((c) => c.priceGbp).filter((p): p is number => typeof p === 'number');
    if (prices.length > 0) {
      const min = Math.min(...prices);
      const max = Math.max(...prices);
      lines.push(`MarketCheck Comparables (${prices.length} live UK listings): £${min.toLocaleString()} to £${max.toLocaleString()}.`);
    }
  }

  if (enh.smrBudget?.totalBudgetGbp) {
    const perYear = Math.round((enh.smrBudget.totalBudgetGbp / Math.max(1, enh.smrBudget.termMonths)) * 12);
    lines.push(
      `Solifi SMR Forecast (${enh.smrBudget.termMonths}m / ${enh.smrBudget.milesPerAnnum.toLocaleString()} mi/yr): £${Math.round(enh.smrBudget.totalBudgetGbp).toLocaleString()} total (~£${perYear.toLocaleString()}/yr).`,
    );
  }

  if (enh.fuelCost?.annualFuelCostGbp) {
    lines.push(
      `Solifi Fuel Cost: ${enh.fuelCost.pencePerMile ?? 'n/a'}p/mile (~£${Math.round(enh.fuelCost.annualFuelCostGbp).toLocaleString()}/yr).`,
    );
  } else if (enh.isElectricVehicle) {
    lines.push('Fuel Cost: Pure Electric Vehicle — ICE petrol/diesel fuel cost stream skipped.');
  }

  if (enh.annualRoadTax?.annualRflGbp) {
    lines.push(
      `Annual UK Road Tax (VED): £${Math.round(enh.annualRoadTax.annualRflGbp)}/yr${enh.annualRoadTax.isPremiumSupplementApplicable ? ` (Expensive car supplement applies: £${Math.round(enh.annualRoadTax.annualRflPremiumGbp ?? 0)}/yr)` : ''}.`,
    );
  }

  if (enh.predictedLifespan?.yearsLeftPrediction) {
    lines.push(
      `AutoPredict Lifespan: ~${enh.predictedLifespan.yearsLeftPrediction} remaining years on road (${enh.predictedLifespan.oneYearSurvivalPct ?? 'n/a'}% 1-year probability).`,
    );
  }

  return lines.join('\n');
}
