import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  B2C_RETAIL_ENDPOINT_SPECS,
  calculateRetailSupplierCostTotals,
  extractBestSolifiIdsCode,
  isChargeableOneAutoHttpStatus,
  isPureElectricVehicle,
  mapAnnualRoadTax,
  mapAutoPredictLifespan,
  mapBregoCurrentAndFuture,
  mapBregoDesirability,
  mapCazanaPreviousAdverts,
  mapCombinedRecalls,
  mapExperianMileage,
  mapMarketCheckComparables,
  mapServiceHistoryEvents,
  mapSolifiFuelCost,
  mapSolifiServiceSchedule,
  mapSolifiSmrBudget,
  mapSolifiStandardEquipment,
  mapSolifiTechnicalData,
  mapTaxiHistory,
} from '../../../supabase/functions/_shared/retailOneAutoSpec';
import {
  buildDemoRetailEnhanced,
  buildEnhancedAiContextSummary,
} from '../retailEnhancedApi';
import { isDemoOrSandboxItem } from '../cloudReports';
import { CAR_CHECK_BUNDLES } from '../pricingCatalog';
import type { ScanBatchItem } from '../../types/plateIntel';

const ROOT = path.resolve(__dirname, '../../..');

describe('B2C Retail Enhanced Report — Verified One Auto API Cost Model & EV Rules', () => {
  it('meets the exact £5.17 Enterprise, £7.39 Business, and £11.23 PrePay conventional supplier cost totals', () => {
    const conv = calculateRetailSupplierCostTotals({ isElectricVehicle: false });
    expect(conv.includedStreamCount).toBe(19);
    expect(conv.enterprisePence).toBe(517); // £5.17 exact
    expect(conv.businessPence).toBe(739); // £7.39 exact
    expect(conv.prepayPence).toBe(1123); // £11.23 exact

    // Never includes Auto Trader or expensive factory build sheets / EV database calls
    const endpoints = B2C_RETAIL_ENDPOINT_SPECS.map((s) => s.endpoint);
    expect(endpoints.some((e) => e.includes('autotrader'))).toBe(false);
    expect(endpoints.some((e) => e.includes('oebuildsheet'))).toBe(false);
    expect(endpoints.some((e) => e.includes('evdatabase'))).toBe(false);
    expect(endpoints.filter((e) => e.includes('solifi/searchforidscodefromvrm')).length).toBe(1);
  });

  it('handles pure BEVs separately by excluding ICE fuel cost without adding unapproved EV endpoints', () => {
    expect(isPureElectricVehicle('ELECTRICITY')).toBe(true);
    expect(isPureElectricVehicle('Electric')).toBe(true);
    expect(isPureElectricVehicle('PETROL')).toBe(false);
    expect(isPureElectricVehicle('HYBRID ELECTRIC')).toBe(false);
    expect(isPureElectricVehicle('PETROL/ELECTRIC')).toBe(false);

    const evTotals = calculateRetailSupplierCostTotals({ isElectricVehicle: true });
    expect(evTotals.includedStreamCount).toBe(18);
    expect(evTotals.enterprisePence).toBe(513); // £5.17 minus £0.04 ICE fuel cost
  });

  it('enforces One Auto API HTTP status chargeability rules (only live 200 is chargeable)', () => {
    expect(isChargeableOneAutoHttpStatus(200, false)).toBe(true);
    expect(isChargeableOneAutoHttpStatus(200, true)).toBe(false); // cached = non-chargeable
    expect(isChargeableOneAutoHttpStatus(202, false)).toBe(false); // async accepted
    expect(isChargeableOneAutoHttpStatus(204, false)).toBe(false); // no content / unavailable
    expect(isChargeableOneAutoHttpStatus(400, false)).toBe(false);
    expect(isChargeableOneAutoHttpStatus(403, false)).toBe(false);
    expect(isChargeableOneAutoHttpStatus(429, false)).toBe(false);
    expect(isChargeableOneAutoHttpStatus(500, false)).toBe(false);
    expect(isChargeableOneAutoHttpStatus(503, false)).toBe(false);
  });
});

describe('B2C Retail Enhanced Report — One Auto API Response Mappers', () => {
  it('maps every enhanced One Auto API response cleanly without fabricating missing fields', () => {
    const mileage = mapExperianMileage({
      mileage_data_items: [
        { date_of_mileage_observation: '2024-05-01', mileage_observed: 38_100, source_of_mileage_observation: 'NMR' },
        { date_of_mileage_observation: '2022-04-01', mileage_observed: 24_200, source_of_mileage_observation: 'Dealer' },
      ],
    });
    expect(mileage).toHaveLength(2);
    expect(mileage[0]!.date).toBe('2022-04-01');

    const taxi = mapTaxiHistory({
      is_possible_taxi: true,
      possible_taxi_reason: 'Matched council PHV register',
      taxi_records: [{ taxi_record_id: 99, licence_authority: 'TfL', is_wheelchair_adapted: false }],
    });
    expect(taxi.isPossibleTaxi).toBe(true);
    expect(taxi.records[0]!.authority).toBe('TfL');

    const recalls = mapCombinedRecalls({
      recall_status: 'OUTSTANDING',
      recall_qty: 1,
      recall_data_items: [{ recall_desc: 'Airbag inflator check' }],
    });
    expect(recalls.recallCount).toBe(1);
    expect(recalls.recalls[0]!.description).toContain('Airbag');

    const srv = mapServiceHistoryEvents({
      service_events: [
        { date_of_service_event: '2025-09-18', mileage_observed: 44_320, mileage_unit: 'MI', service_provider: 'BMW', service_type: 'Major', service_actions: ['Oil', 'Plugs'] },
      ],
    });
    expect(srv[0]!.actions).toEqual(['Oil', 'Plugs']);

    const adverts = mapCazanaPreviousAdverts({
      result: [
        {
          first_seen_date: '2025-01-01',
          last_seen_date: '2025-01-20',
          advertised_price_gbp: 34950,
          mileage_observed: 45100,
          seller_name: 'Prestige Ltd',
          dealer_type: 'Independent',
          image_links: 'https://img.example.com/1.jpg,https://img.example.com/2.jpg',
        },
      ],
    });
    expect(adverts[0]!.priceGbp).toBe(34950);
    expect(adverts[0]!.imageUrls).toHaveLength(2);

    const brego = mapBregoCurrentAndFuture(
      {
        brego_derivative_id: 'B123',
        vehicle_desc: 'BMW M3 Competition',
        valuations: [
          { version: 'Current', current_mileage: 46000, retail_average_valuation: 36500, trade_average_valuation: 30400 },
          { version: '+36m', current_mileage: 76000, retail_average_valuation: 29500, trade_average_valuation: 24500 },
        ],
      },
      46000,
      10000,
    );
    expect(brego.current?.retailAverage).toBe(36500);
    expect(brego.forecastPoints).toHaveLength(2);

    const des = mapBregoDesirability({
      regions: [{ region: 'National', desirability_rating: 84, average_advert_days: 22, advert_qty: 40 }],
    });
    expect(des[0]!.desirabilityRating).toBe(84);

    const comps = mapMarketCheckComparables({
      advert_list: [{ advert_id: 'c1', advert_heading: '2017 M3', advertised_price_gbp: 35995, mileage_observed: 48000 }],
    });
    expect(comps[0]!.priceGbp).toBe(35995);

    const bestIds = extractBestSolifiIdsCode([
      { ids_code: 'LOW', confidence_ranking: 2 },
      { ids_code: 'BEST123', vehicle_desc: 'BMW M3 Comp', confidence_ranking: 1 },
    ]);
    expect(bestIds.idsCode).toBe('BEST123');

    const tech = mapSolifiTechnicalData('BEST123', {
      basic_vehicle_info: { vehicle_desc: 'BMW M3', number_doors: 4, number_seats: 5 },
      insurance_data: { insurance_group_1to50: '43E' },
      engine_data: { power_bhp: 444, wltp_combined_mpg: 28.5 },
    });
    expect(tech.insuranceGroup1To50).toBe('43E');
    expect(tech.powerBhp).toBe(444);

    const equip = mapSolifiStandardEquipment([
      { feature_category: 'Chassis', feature_desc: 'Adaptive M Suspension', feature_status: 'Standard' },
    ]);
    expect(equip[0]!.description).toBe('Adaptive M Suspension');

    const sched = mapSolifiServiceSchedule({
      service_consumables_info: { oil_capacity_litres: 6.5 },
      service_regimes: [{ is_variable_servicing: true, service_intervals: [{ service_name: 'Oil', service_interval_miles: 12000, service_interval_months: 24 }] }],
    });
    expect(sched.oilCapacityLitres).toBe(6.5);

    const smr = mapSolifiSmrBudget({ total_budget_gbp: 4500, servicing_budget_gbp: 1200, pence_per_mile: 18.5 }, 36, 10000);
    expect(smr.totalBudgetGbp).toBe(4500);

    const fuel = mapSolifiFuelCost({ pence_per_mile: 23.4, total_fuel_cost_per_annum: 2340 }, 10000);
    expect(fuel.annualFuelCostGbp).toBe(2340);

    const life = mapAutoPredictLifespan({ years_left_prediction: 8.6, one_year_prediction: 97.4 });
    expect(life.yearsLeftPrediction).toBe(8.6);

    const tax = mapAnnualRoadTax({ '12_month_rfl': 195, '12_month_rfl_premium': 620, is_premium: false });
    expect(tax.annualRflGbp).toBe(195);
  });
});

describe('B2C Retail Enhanced Report — Demo Safety, AI Context & Preserved Retail Pricing', () => {
  it('marks sample report data as demo, blocks saving demo items to customer cloud reports, and injects enhanced context safely into AI', () => {
    const demo = buildDemoRetailEnhanced('YN67KXF');
    expect(demo.isDemoData).toBe(true);
    expect(demo.serviceHistory?.events.length).toBeGreaterThan(0);
    expect(demo.historicalAdverts.length).toBeGreaterThan(0);
    expect(demo.comparables.length).toBeGreaterThan(0);

    const fakeBatchItem = {
      id: 'demo-1',
      candidate: {
        id: 'c1',
        rawText: 'YN67 KXF',
        normalised: 'YN67KXF',
        formatted: 'YN67 KXF',
        confidence: 1,
        confirmed: true,
        source: 'manual',
        vehicleHint: '',
        ambiguousChars: false,
      },
      stages: { ocr: 'success', vehicle: 'success', osint: 'idle', salvage: 'idle', provenance: 'idle' },
      vehicleData: null,
      osintData: null,
      salvageData: null,
      salvageError: null,
      provenanceData: null,
      provenanceError: null,
      enhancedData: demo,
      errors: [],
      startedAt: new Date().toISOString(),
    } as ScanBatchItem;

    expect(isDemoOrSandboxItem(fakeBatchItem)).toBe(true);

    // When Experian provenance is missing, AI context explicitly forbids assuming clear
    const summary = buildEnhancedAiContextSummary({ provenance: null, salvage: null, enhanced: demo });
    expect(summary).toContain('Experian AutoCheck: UNAVAILABLE / NOT CONFIRMED');
    expect(summary).toContain('Brego Valuations');
    expect(summary).toContain('Solifi SMR Forecast');
  });

  it('preserves existing retail selling prices unchanged (£19.99 / £33.98 / £44.97)', () => {
    expect(CAR_CHECK_BUNDLES.find((b) => b.id === 'single_check')?.totalPricePence).toBe(1999);
    expect(CAR_CHECK_BUNDLES.find((b) => b.id === 'bundle_2')?.totalPricePence).toBe(3398);
    expect(CAR_CHECK_BUNDLES.find((b) => b.id === 'bundle_3')?.totalPricePence).toBe(4497);
  });

  it('enforces RLS, zero auth.role(), Brego-first retail valuation, licensing gate & async callback token security', () => {
    const sql = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/20261223000000_b2c_enhanced_retail_report.sql'),
      'utf8',
    );
    const enhancedFn = fs.readFileSync(
      path.join(ROOT, 'supabase/functions/vehicle-retail-enhanced/index.ts'),
      'utf8',
    );
    const callbackFn = fs.readFileSync(
      path.join(ROOT, 'supabase/functions/oneauto-service-history-callback/index.ts'),
      'utf8',
    );
    const provFn = fs.readFileSync(
      path.join(ROOT, 'supabase/functions/vehicle-provenance/index.ts'),
      'utf8',
    );

    expect(sql).not.toContain('auth.role()');
    expect(sql).toContain('alter table public.retail_supplier_call_logs enable row level security');
    expect(sql).toContain('alter table public.retail_service_history_jobs enable row level security');

    expect(enhancedFn).toContain('RETAIL_ENHANCED_ONEAUTO_ENABLED');
    expect(enhancedFn).toContain('/brego/currentandfuturevaluationsfromvrm/v2');
    expect(enhancedFn).toContain('/solifi/searchforidscodefromvrm/v2');
    expect(enhancedFn).toContain('retail_supplier_call_logs');
    expect(enhancedFn).not.toContain('autotrader/');

    expect(callbackFn).toContain('job_token');
    expect(callbackFn).toContain('duplicate: true');

    expect(provFn).toContain('AUTO_TRADER_LICENSED');
    expect(provFn).toContain('skipValuation');
  });
});
