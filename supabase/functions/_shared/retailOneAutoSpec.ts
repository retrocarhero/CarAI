/**
 * Authoritative Car AI B2C Retail Report — One Auto API Data Specification,
 * Official GB Tier Pricing (PrePay / Business / Enterprise, ex-VAT),
 * EV Applicability Rules, Charging Conditions & Pure Response Mappers.
 *
 * Verified against official One Auto API documentation:
 * - Pricing: https://www.oneautoapi.com/pricing/gb/
 * - OpenAPI: https://swagger.oneautoapi.com/complete.json
 *
 * Zero Deno-only globals so this module runs identically in Deno Edge Functions
 * and Node/Vitest unit tests.
 */

export type RetailStreamKey =
  | 'experian_autocheck'
  | 'salvageguide'
  | 'experian_mileage'
  | 'taxi_history'
  | 'combined_recalls'
  | 'oe_service_history'
  | 'cazana_previous_adverts'
  | 'brego_valuations'
  | 'brego_desirability'
  | 'marketcheck_comparables'
  | 'solifi_ids_code'
  | 'solifi_technical_data'
  | 'solifi_standard_equipment'
  | 'solifi_service_schedule'
  | 'solifi_smr_budget'
  | 'solifi_ppm_fuel_cost'
  | 'autopredict_lifespan'
  | 'oneauto_vehicle_tax'
  | 'dvla_dvsa_direct';

export type RetailStreamOutcome =
  | 'verified_clear'
  | 'verified_adverse'
  | 'partial'
  | 'pending'
  | 'unavailable'
  | 'unsupported_ev'
  | 'supplier_timeout'
  | 'invalid_response'
  | 'not_performed';

export interface RetailEndpointCostSpec {
  key: RetailStreamKey;
  label: string;
  provider: string;
  endpoint: string;
  method: 'GET';
  prepayPence: number;
  businessPence: number;
  enterprisePence: number;
  asyncWorkflow: boolean;
  requiresSolifiIdsCode: boolean;
  /** False for pure ICE fuel-cost stream on BEVs; never auto-adds paid EV Database calls. */
  applicableToEv: boolean;
  notes: string;
}

/**
 * Exact 19-stream B2C retail specification (18 One Auto API endpoints + existing direct DVLA/DVSA).
 * Target Enterprise conventional-vehicle total: exactly 517p (£5.17 ex-VAT).
 */
export const B2C_RETAIL_ENDPOINT_SPECS: readonly RetailEndpointCostSpec[] = [
  {
    key: 'experian_autocheck',
    label: 'Experian AutoCheck (Finance, Stolen, MIAFTR, Keepers, Plates)',
    provider: 'Experian AutoCheck',
    endpoint: '/experian/autocheck/v3',
    method: 'GET',
    prepayPence: 200,
    businessPence: 150,
    enterprisePence: 110,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'Single call covers finance, stolen, MIAFTR write-off, high-risk, keeper, colour & plate changes — no duplicate sub-checks.',
  },
  {
    key: 'salvageguide',
    label: 'SalvageGuide History & Photographs',
    provider: 'SalvageGuide',
    endpoint: '/carguide/salvagecheck/v2',
    method: 'GET',
    prepayPence: 50,
    businessPence: 20,
    enterprisePence: 10,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'UK salvage auction lots, damage categories and historical lot imagery.',
  },
  {
    key: 'experian_mileage',
    label: 'Independent Mileage Verification',
    provider: 'Experian Mileage Check',
    endpoint: '/experian/mileagecheck/v3',
    method: 'GET',
    prepayPence: 80,
    businessPence: 55,
    enterprisePence: 30,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'National Mileage Register (NMR) / independent odometer observations beyond DVSA MOTs.',
  },
  {
    key: 'taxi_history',
    label: 'Taxi & Private Hire History',
    provider: 'CarGuide Taxi Check',
    endpoint: '/carguide/taxicheck/v2',
    method: 'GET',
    prepayPence: 50,
    businessPence: 20,
    enterprisePence: 10,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'UK local-authority taxi and private hire licensing records.',
  },
  {
    key: 'combined_recalls',
    label: 'Combined Manufacturer Recall Check (DVSA + SMMT)',
    provider: 'One Auto Combined Recalls',
    endpoint: '/oneauto/combinedrecallcheckfromvrm/v2',
    method: 'GET',
    prepayPence: 100,
    businessPence: 40,
    enterprisePence: 20,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'Combines DVSA and SMMT safety recall registers.',
  },
  {
    key: 'oe_service_history',
    label: 'Manufacturer Digital Service History',
    provider: 'EzyVIN / One Auto OE Service History',
    endpoint: '/ezyvin/servicehistoryfromvrm/',
    method: 'GET',
    prepayPence: 250,
    businessPence: 230,
    enterprisePence: 210,
    asyncWorkflow: true,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'Asynchronous API (202 non-chargeable while queued; 200 chargeable on delivery; 204 non-chargeable if unavailable). Covers 31 OEMs.',
  },
  {
    key: 'cazana_previous_adverts',
    label: 'Cazana Historical Adverts & Photographs',
    provider: 'Percayso / Cazana',
    endpoint: '/percayso/previousadvertsfromvrm/',
    method: 'GET',
    prepayPence: 49,
    businessPence: 29,
    enterprisePence: 20,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'Chronological prior UK adverts, asking prices, observed mileages, sellers & listing photos.',
  },
  {
    key: 'brego_valuations',
    label: 'Brego Current & Future Valuations (Combined)',
    provider: 'Brego',
    endpoint: '/brego/currentandfuturevaluationsfromvrm/v2',
    method: 'GET',
    prepayPence: 95,
    businessPence: 60,
    enterprisePence: 39,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'Replaces Auto Trader for B2C retail; single combined current + future forecast endpoint avoids buying separate current & future calls.',
  },
  {
    key: 'brego_desirability',
    label: 'Brego Desirability & Market Demand',
    provider: 'Brego',
    endpoint: '/brego/desirabilityratingfromvrm/v2',
    method: 'GET',
    prepayPence: 40,
    businessPence: 25,
    enterprisePence: 10,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'Regional days-on-market, supply counts, price movement & desirability rating.',
  },
  {
    key: 'marketcheck_comparables',
    label: 'Comparable Advertised Vehicles',
    provider: 'MarketCheck UK',
    endpoint: '/marketcheck/similarlistingsfromvrm/v2',
    method: 'GET',
    prepayPence: 49,
    businessPence: 29,
    enterprisePence: 20,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'Live UK comparable listings for similar make/model/trim/age vehicles.',
  },
  {
    key: 'solifi_ids_code',
    label: 'Solifi Vehicle Identification Code (IDS)',
    provider: 'Solifi',
    endpoint: '/solifi/searchforidscodefromvrm/v2',
    method: 'GET',
    prepayPence: 15,
    businessPence: 10,
    enterprisePence: 5,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'Retrieved once (£0.05 Enterprise vs £0.10 DVLA-bundled lookup) and reused across all 5 downstream Solifi endpoints.',
  },
  {
    key: 'solifi_technical_data',
    label: 'Detailed Technical Specification',
    provider: 'Solifi',
    endpoint: '/solifi/technicaldatafromidscode/v2',
    method: 'GET',
    prepayPence: 12,
    businessPence: 8,
    enterprisePence: 4,
    asyncWorkflow: false,
    requiresSolifiIdsCode: true,
    applicableToEv: true,
    notes: '70+ fields: engine, power, WLTP/NEDC mpg, insurance group 1–50, weights, dimensions, capacities & core EV specs.',
  },
  {
    key: 'solifi_standard_equipment',
    label: 'Standard Equipment Specification',
    provider: 'Solifi',
    endpoint: '/solifi/standardequipmentfromidscode/v2',
    method: 'GET',
    prepayPence: 9,
    businessPence: 6,
    enterprisePence: 3,
    asyncWorkflow: false,
    requiresSolifiIdsCode: true,
    applicableToEv: true,
    notes: 'Standard derivative equipment (NOT an individual factory build sheet).',
  },
  {
    key: 'solifi_service_schedule',
    label: 'Solifi Service Schedules',
    provider: 'Solifi',
    endpoint: '/solifi/serviceschedulefromidscode/v2',
    method: 'GET',
    prepayPence: 9,
    businessPence: 6,
    enterprisePence: 3,
    asyncWorkflow: false,
    requiresSolifiIdsCode: true,
    applicableToEv: true,
    notes: 'Manufacturer service intervals, consumables capacities & schedule costs.',
  },
  {
    key: 'solifi_smr_budget',
    label: 'Service, Maintenance & Repair (SMR) Forecast',
    provider: 'Solifi',
    endpoint: '/solifi/smrbudgetfromidscode/v2',
    method: 'GET',
    prepayPence: 75,
    businessPence: 30,
    enterprisePence: 15,
    asyncWorkflow: false,
    requiresSolifiIdsCode: true,
    applicableToEv: true,
    notes: 'Servicing, repairs, tyres, MOT and inspection expenditure forecast (vehicles up to 12 years old).',
  },
  {
    key: 'solifi_ppm_fuel_cost',
    label: 'Fuel Cost Per Mile',
    provider: 'Solifi',
    endpoint: '/solifi/ppmfuelcost/v2',
    method: 'GET',
    prepayPence: 20,
    businessPence: 10,
    enterprisePence: 4,
    asyncWorkflow: false,
    requiresSolifiIdsCode: true,
    applicableToEv: false,
    notes: 'Petrol/diesel/PHEV pence-per-mile fuel cost; skipped on pure BEVs unless approved.',
  },
  {
    key: 'autopredict_lifespan',
    label: 'Predicted Vehicle Lifespan',
    provider: 'AutoPredict',
    endpoint: '/autopredict/predict/v2',
    method: 'GET',
    prepayPence: 10,
    businessPence: 6,
    enterprisePence: 2,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'Predicted remaining years on road & 1-year survival probability.',
  },
  {
    key: 'oneauto_vehicle_tax',
    label: 'Annual Road Tax Calculation (VED)',
    provider: 'One Auto Vehicle Tax',
    endpoint: '/oneauto/vehicletaxfromvrm/v2',
    method: 'GET',
    prepayPence: 10,
    businessPence: 5,
    enterprisePence: 2,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'Annual UK VED / road tax including £40k+ expensive-car supplement indicator.',
  },
  {
    key: 'dvla_dvsa_direct',
    label: 'Existing Direct DVLA & DVSA Data',
    provider: 'DVLA VES & DVSA MOT API',
    endpoint: 'direct',
    method: 'GET',
    prepayPence: 0,
    businessPence: 0,
    enterprisePence: 0,
    asyncWorkflow: false,
    requiresSolifiIdsCode: false,
    applicableToEv: true,
    notes: 'Free official UK government APIs preserved intact.',
  },
] as const;

export const RETAIL_SPEC_BY_KEY: Record<RetailStreamKey, RetailEndpointCostSpec> =
  Object.fromEntries(B2C_RETAIL_ENDPOINT_SPECS.map((s) => [s.key, s])) as Record<
    RetailStreamKey,
    RetailEndpointCostSpec
  >;

export function calculateRetailSupplierCostTotals(options?: { isElectricVehicle?: boolean }): {
  prepayPence: number;
  businessPence: number;
  enterprisePence: number;
  includedStreamCount: number;
} {
  const isEv = Boolean(options?.isElectricVehicle);
  let prepayPence = 0;
  let businessPence = 0;
  let enterprisePence = 0;
  let includedStreamCount = 0;

  for (const s of B2C_RETAIL_ENDPOINT_SPECS) {
    if (isEv && !s.applicableToEv) continue;
    prepayPence += s.prepayPence;
    businessPence += s.businessPence;
    enterprisePence += s.enterprisePence;
    includedStreamCount += 1;
  }
  return { prepayPence, businessPence, enterprisePence, includedStreamCount };
}

/**
 * Pure EV detector from DVLA / Solifi fuel descriptors.
 * Distinguishes pure Battery Electric Vehicles (BEV) from Hybrids / PHEVs.
 */
export function isPureElectricVehicle(fuelType?: string | null): boolean {
  const norm = (fuelType ?? '').trim().toUpperCase();
  if (!norm) return false;
  if (norm.includes('HYBRID') || norm.includes('PETROL') || norm.includes('DIESEL')) {
    return false;
  }
  return norm === 'ELECTRICITY' || norm === 'ELECTRIC' || norm === 'BEV' || norm === 'BATTERY ELECTRIC';
}

/**
 * Official One Auto API billing status rule (verified from oneautoapi.com service docs):
 * - HTTP 200: chargeable (when response returned from supplier, not local cache)
 * - HTTP 202 (async queued), 204 (no content/unavailable), 400, 401, 403, 404, 429, 500, 503: non-chargeable
 */
export function isChargeableOneAutoHttpStatus(httpStatus: number, fromCache: boolean): boolean {
  if (fromCache) return false;
  return httpStatus === 200;
}

// ---------------------------------------------------------------------------
// Pure mappers for every enhanced One Auto API response payload
// ---------------------------------------------------------------------------

function asStr(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
}

function asNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const cleaned = v.replace(/[^0-9.-]/g, '');
    if (cleaned) {
      const n = Number.parseFloat(cleaned);
      return Number.isFinite(n) ? n : null;
    }
  }
  return null;
}

function asInt(v: unknown): number | null {
  const n = asNum(v);
  return n === null ? null : Math.round(n);
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asArr(v: unknown): Array<Record<string, unknown>> {
  return Array.isArray(v)
    ? v.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    : [];
}

export interface IndependentMileageObservation {
  date: string;
  mileage: number;
  source: string;
  subSource: string | null;
}

export interface TaxiHistoryData {
  isPossibleTaxi: boolean;
  reason: string | null;
  records: Array<{
    recordId: string | number;
    authority: string | null;
    licenceStartDate: string | null;
    licenceExpiryDate: string | null;
    wheelchairAdapted: boolean;
    holderName: string | null;
  }>;
}

export interface CombinedRecallData {
  recallStatus: string | null;
  source: string | null;
  checkedAt: string | null;
  manufacturerRecallUrl: string | null;
  recallCount: number;
  recalls: Array<{ description: string }>;
}

export interface ManufacturerServiceEvent {
  date: string;
  mileage: number | null;
  mileageUnit: string;
  provider: string | null;
  serviceType: string | null;
  actions: string[];
}

export interface ManufacturerServiceHistoryData {
  jobId?: string | null;
  status: 'completed' | 'pending' | 'unavailable' | 'failed';
  vin: string | null;
  events: ManufacturerServiceEvent[];
  note?: string | null;
}

export interface HistoricalAdvertItem {
  firstSeenDate: string | null;
  lastSeenDate: string | null;
  priceGbp: number | null;
  mileage: number | null;
  sellerName: string | null;
  dealerType: string | null;
  advertText: string | null;
  imageUrls: string[];
  vrm: string | null;
}

export interface BregoValuationPoint {
  version: string;
  mileage: number | null;
  retailLow: number | null;
  retailAverage: number | null;
  retailHigh: number | null;
  tradeLow: number | null;
  tradeAverage: number | null;
  tradeHigh: number | null;
}

export interface BregoCombinedValuationData {
  derivativeId: string | null;
  vehicleDesc: string | null;
  vehicleType: string | null;
  vin: string | null;
  currentMileage: number;
  milesPerAnnum: number;
  current: BregoValuationPoint | null;
  forecastPoints: BregoValuationPoint[];
}

export interface BregoDesirabilityRegion {
  region: string;
  desirabilityRating: number | null;
  desirabilityRatingLastMonth: number | null;
  averageAdvertDays: number | null;
  advertQty: number | null;
  weeklyAdvertQtyChange: number | null;
  averageAdvertPriceChange: number | null;
  minAdvertPrice: number | null;
  maxAdvertPrice: number | null;
  minAdvertMileage: number | null;
  maxAdvertMileage: number | null;
}

export interface ComparableAdvertItem {
  advertId: string;
  vrm: string | null;
  heading: string;
  priceGbp: number | null;
  priceChangePct: number | null;
  mileage: number | null;
  distanceMiles: number | null;
  daysOnMarket: number | null;
  colour: string | null;
  sellerType: string | null;
  sellerName: string | null;
  city: string | null;
  url: string | null;
  imageUrl: string | null;
  year: number | null;
  transmission: string | null;
  fuelType: string | null;
}

export interface SolifiTechnicalSpecData {
  idsCode: string;
  vehicleDesc: string | null;
  trimLevel: string | null;
  bodyType: string | null;
  fuelType: string | null;
  transmission: string | null;
  drivetrain: string | null;
  doors: number | null;
  seats: number | null;
  gears: number | null;
  insuranceGroup1To50: string | null;
  topSpeedMph: number | null;
  zeroTo60Mph: number | null;
  powerBhp: number | null;
  powerPs: number | null;
  torqueNm: number | null;
  engineCapacityCc: number | null;
  cylinders: number | null;
  fuelDelivery: string | null;
  emissionClass: string | null;
  co2Gkm: number | null;
  wltpCombinedMpg: number | null;
  nedcCombinedMpg: number | null;
  fuelCapacityLitres: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  wheelbaseMm: number | null;
  kerbWeightKg: number | null;
  grossWeightKg: number | null;
  bootspaceLitres: number | null;
  maxBrakedTowingKg: number | null;
  evBatteryKwh: number | null;
  evUsableBatteryKwh: number | null;
  evRangeMiles: number | null;
}

export interface SolifiStandardEquipmentItem {
  category: string;
  description: string;
  genericDescription: string | null;
  status: string | null;
}

export interface SolifiServiceScheduleData {
  oilCapacityLitres: number | null;
  coolantCapacityLitres: number | null;
  gearboxCapacityLitres: number | null;
  isVariableServicing: boolean;
  intervals: Array<{
    name: string;
    intervalMiles: number | null;
    intervalMonths: number | null;
  }>;
  scheduleSteps: Array<{
    miles: number | null;
    months: number | null;
    partsCostExVatGbp: number | null;
    labourHours: number | null;
    labourCostExVatGbp: number | null;
  }>;
}

export interface SolifiSmrBudgetData {
  termMonths: number;
  milesPerAnnum: number;
  servicingGbp: number | null;
  repairsGbp: number | null;
  tyresGbp: number | null;
  motGbp: number | null;
  inspectionGbp: number | null;
  totalBudgetGbp: number | null;
  pencePerMile: number | null;
  isInterpolated: boolean;
  isExtrapolated: boolean;
}

export interface SolifiFuelCostData {
  milesPerAnnum: number;
  pencePerMile: number | null;
  annualFuelCostGbp: number | null;
}

export interface AutoPredictLifespanData {
  yearsLeftPrediction: number | null;
  predictionText: string | null;
  oneYearSurvivalPct: number | null;
}

export interface AnnualRoadTaxData {
  firstYearRflGbp: number | null;
  annualRflGbp: number | null;
  annualRflPremiumGbp: number | null;
  isPremiumSupplementApplicable: boolean;
  co2Gkm: number | null;
}

export function mapExperianMileage(result: Record<string, unknown>): IndependentMileageObservation[] {
  return asArr(result.mileage_data_items)
    .map((m) => ({
      date: asStr(m.date_of_mileage_observation) ?? '',
      mileage: asInt(m.mileage_observed) ?? -1,
      source: asStr(m.source_of_mileage_observation) ?? 'Independent registry',
      subSource: asStr(m.sub_source_of_mileage_observation),
    }))
    .filter((m) => m.date.length > 0 && m.mileage >= 0)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function mapTaxiHistory(result: Record<string, unknown>): TaxiHistoryData {
  const records = asArr(result.taxi_records).map((r, i) => ({
    recordId: asInt(r.taxi_record_id) ?? i + 1,
    authority: asStr(r.licence_authority),
    licenceStartDate: asStr(r.licence_start_date),
    licenceExpiryDate: asStr(r.licence_expiry_date),
    wheelchairAdapted: Boolean(r.is_wheelchair_adapted),
    holderName: asStr(r.licence_holder_name),
  }));
  return {
    isPossibleTaxi: Boolean(result.is_possible_taxi) || records.length > 0,
    reason: asStr(result.possible_taxi_reason),
    records,
  };
}

export function mapCombinedRecalls(result: Record<string, unknown>): CombinedRecallData {
  const recalls = asArr(result.recall_data_items)
    .map((r) => ({ description: asStr(r.recall_desc) ?? 'Manufacturer safety recall recorded' }))
    .filter((r) => r.description.length > 0);
  return {
    recallStatus: asStr(result.recall_status),
    source: asStr(result.recall_status_source),
    checkedAt: asStr(result.recall_status_checked_datetime),
    manufacturerRecallUrl: asStr(result.manufacturer_recall_check_url),
    recallCount: asInt(result.recall_qty) ?? recalls.length,
    recalls,
  };
}

export function mapServiceHistoryEvents(result: Record<string, unknown>): ManufacturerServiceEvent[] {
  return asArr(result.service_events)
    .map((ev) => ({
      date: asStr(ev.date_of_service_event) ?? '',
      mileage: asInt(ev.mileage_observed),
      mileageUnit: asStr(ev.mileage_unit) ?? 'MI',
      provider: asStr(ev.service_provider),
      serviceType: asStr(ev.service_type),
      actions: Array.isArray(ev.service_actions)
        ? ev.service_actions.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
        : [],
    }))
    .filter((ev) => ev.date.length > 0)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function mapCazanaPreviousAdverts(result: Record<string, unknown>): HistoricalAdvertItem[] {
  const rows = asArr(result.result);
  return rows
    .map((item) => {
      const rawImgs = item.image_links;
      const imageUrls = Array.isArray(rawImgs)
        ? rawImgs.filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u))
        : typeof rawImgs === 'string' && rawImgs.trim().length > 0
          ? rawImgs
              .split(/[,\s|]+/)
              .map((s) => s.trim())
              .filter((u) => /^https?:\/\//i.test(u))
          : [];
      return {
        firstSeenDate: asStr(item.first_seen_date),
        lastSeenDate: asStr(item.last_seen_date),
        priceGbp: asInt(item.advertised_price_gbp),
        mileage: asInt(item.mileage_observed),
        sellerName: asStr(item.seller_name),
        dealerType: asStr(item.dealer_type),
        advertText: asStr(item.advert_text),
        imageUrls: imageUrls.slice(0, 6),
        vrm: asStr(item.vehicle_registration_mark),
      };
    })
    .sort((a, b) => (b.lastSeenDate ?? b.firstSeenDate ?? '').localeCompare(a.lastSeenDate ?? a.firstSeenDate ?? ''));
}

export function mapBregoCurrentAndFuture(
  result: Record<string, unknown>,
  currentMileage: number,
  milesPerAnnum: number,
): BregoCombinedValuationData {
  const points: BregoValuationPoint[] = asArr(result.valuations).map((v, idx) => ({
    version: asStr(v.version) ?? (idx === 0 ? 'Current' : `Forecast +${idx * 12}m`),
    mileage: asInt(v.current_mileage),
    retailLow: asInt(v.retail_low_valuation),
    retailAverage: asInt(v.retail_average_valuation),
    retailHigh: asInt(v.retail_high_valuation),
    tradeLow: asInt(v.trade_low_valuation),
    tradeAverage: asInt(v.trade_average_valuation),
    tradeHigh: asInt(v.trade_high_valuation),
  }));

  const currentIdx = points.findIndex((p) => /current|now|today/i.test(p.version));
  const current = currentIdx >= 0 ? points[currentIdx]! : points[0] ?? null;

  return {
    derivativeId: asStr(result.brego_derivative_id),
    vehicleDesc: asStr(result.vehicle_desc),
    vehicleType: asStr(result.vehicle_type),
    vin: asStr(result.vehicle_identification_number),
    currentMileage,
    milesPerAnnum,
    current,
    forecastPoints: points,
  };
}

export function mapBregoDesirability(result: Record<string, unknown>): BregoDesirabilityRegion[] {
  return asArr(result.regions).map((r) => ({
    region: asStr(r.region) ?? 'United Kingdom',
    desirabilityRating: asInt(r.desirability_rating),
    desirabilityRatingLastMonth: asInt(r.desirability_rating_last_month),
    averageAdvertDays: asInt(r.average_advert_days),
    advertQty: asInt(r.advert_qty),
    weeklyAdvertQtyChange: asInt(r.weekly_advert_qty_change),
    averageAdvertPriceChange: asInt(r.average_advert_price_change),
    minAdvertPrice: asInt(r.min_advert_price),
    maxAdvertPrice: asInt(r.max_advert_price),
    minAdvertMileage: asInt(r.min_advert_mileage),
    maxAdvertMileage: asInt(r.max_advert_mileage),
  }));
}

export function mapMarketCheckComparables(result: Record<string, unknown>): ComparableAdvertItem[] {
  return asArr(result.advert_list)
    .slice(0, 12)
    .map((a, idx) => {
      const loc = asObj(a.vehicle_location_details);
      const dealer = asObj(a.dealer_details);
      const vd = asObj(a.vehicle_data);
      const imgs = Array.isArray(a.image_links)
        ? a.image_links.filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u))
        : [];
      return {
        advertId: asStr(a.advert_id) ?? `comp-${idx + 1}`,
        vrm: asStr(a.vehicle_registration_mark),
        heading:
          asStr(a.advert_heading) ??
          ([asInt(vd?.first_registration_year), asStr(vd?.manufacturer_desc), asStr(vd?.model_range_desc)]
            .filter(Boolean)
            .join(' ') ||
          'Comparable vehicle'),
        priceGbp: asInt(a.advertised_price_gbp),
        priceChangePct: asNum(a.price_change_percentage),
        mileage: asInt(a.mileage_observed),
        distanceMiles: asInt(a.distance_miles),
        daysOnMarket: asInt(a.days_on_market),
        colour: asStr(a.colour),
        sellerType: asStr(a.seller_type),
        sellerName: asStr(dealer?.dealer_name) ?? asStr(loc?.seller_name),
        city: asStr(loc?.city) ?? asStr(dealer?.city),
        url: asStr(a.vehicle_details_page_url),
        imageUrl: imgs[0] ?? null,
        year: asInt(vd?.first_registration_year),
        transmission: asStr(vd?.transmission_desc),
        fuelType: asStr(vd?.fuel_type_desc),
      };
    });
}

export function extractBestSolifiIdsCode(rawResult: unknown): {
  idsCode: string | null;
  vehicleDesc: string | null;
  confidenceRanking: number | null;
} {
  const arr = asArr(rawResult);
  if (arr.length > 0) {
    const sorted = [...arr].sort(
      (a, b) => (asNum(a.confidence_ranking) ?? 999) - (asNum(b.confidence_ranking) ?? 999),
    );
    const best = sorted[0]!;
    return {
      idsCode: asStr(best.ids_code),
      vehicleDesc: asStr(best.vehicle_desc),
      confidenceRanking: asInt(best.confidence_ranking),
    };
  }
  const obj = asObj(rawResult);
  if (obj) {
    const solifiObj = asObj(obj.solifi) ?? obj;
    return {
      idsCode: asStr(solifiObj.ids_code),
      vehicleDesc: asStr(solifiObj.vehicle_desc),
      confidenceRanking: asInt(solifiObj.confidence_ranking),
    };
  }
  return { idsCode: null, vehicleDesc: null, confidenceRanking: null };
}

export function mapSolifiTechnicalData(
  idsCode: string,
  result: Record<string, unknown>,
): SolifiTechnicalSpecData {
  const basic = asObj(result.basic_vehicle_info) ?? {};
  const ins = asObj(result.insurance_data) ?? {};
  const perf = asObj(result.performance_data) ?? {};
  const wdc = asObj(result.weight_dimension_capacities_data) ?? {};
  const eng = asObj(result.engine_data) ?? {};
  const ev = asObj(result.ev_data) ?? {};

  return {
    idsCode,
    vehicleDesc: asStr(basic.vehicle_desc),
    trimLevel: asStr(basic.trim_level_desc),
    bodyType: asStr(basic.ids_expanded_body_type_desc) ?? asStr(basic.ids_body_type_desc),
    fuelType: asStr(basic.ids_fuel_type_desc),
    transmission: asStr(basic.ids_transmission_desc),
    drivetrain: asStr(basic.ids_drivetrain_type_desc),
    doors: asInt(basic.number_doors),
    seats: asInt(basic.number_seats),
    gears: asInt(basic.number_gears),
    insuranceGroup1To50: asStr(ins.insurance_group_1to50),
    topSpeedMph: asInt(perf.top_speed_mph),
    zeroTo60Mph: asNum(perf['0to60_mph']),
    powerBhp: asNum(eng.power_bhp),
    powerPs: asInt(eng.power_ps),
    torqueNm: asInt(eng.torque_nm),
    engineCapacityCc: asInt(eng.engine_capacity_cc),
    cylinders: asInt(eng.number_cylinders),
    fuelDelivery: asStr(eng.fuel_delivery),
    emissionClass: asStr(eng.emission_class),
    co2Gkm: asInt(eng.co2_gkm),
    wltpCombinedMpg: asNum(eng.wltp_combined_mpg),
    nedcCombinedMpg: asNum(eng.nedc_combined_mpg),
    fuelCapacityLitres: asNum(eng.fuel_capacity_litres),
    lengthMm: asInt(wdc.vehicle_length_mm),
    widthMm: asInt(wdc.vehicle_width_mm),
    heightMm: asInt(wdc.vehicle_height_mm),
    wheelbaseMm: asInt(wdc.vehicle_wheelbase_mm),
    kerbWeightKg: asInt(wdc.min_kerbweight_kg),
    grossWeightKg: asInt(wdc.gross_vehicleweight_kg),
    bootspaceLitres: asNum(wdc.bootspace_litres),
    maxBrakedTowingKg: asInt(wdc.max_braked_towing_weight_kg),
    evBatteryKwh: asNum(ev.battery_capacity_kwh),
    evUsableBatteryKwh: asNum(ev.battery_capacity_usable_kwh),
    evRangeMiles: asInt(ev.battery_range_miles),
  };
}

export function mapSolifiStandardEquipment(rawResult: unknown): SolifiStandardEquipmentItem[] {
  return asArr(rawResult)
    .map((item) => ({
      category: asStr(item.feature_category) ?? 'General',
      description: asStr(item.feature_desc) ?? asStr(item.feature_generic_desc) ?? '',
      genericDescription: asStr(item.feature_generic_desc),
      status: asStr(item.feature_status),
    }))
    .filter((i) => i.description.length > 0);
}

export function mapSolifiServiceSchedule(result: Record<string, unknown>): SolifiServiceScheduleData {
  const cons = asObj(result.service_consumables_info) ?? {};
  const regimes = asArr(result.service_regimes);
  const firstRegime = regimes[0] ?? {};
  return {
    oilCapacityLitres: asNum(cons.oil_capacity_litres),
    coolantCapacityLitres: asNum(cons.coolant_capacity_litres),
    gearboxCapacityLitres: asNum(cons.gearbox_capacity_litres),
    isVariableServicing: Boolean(firstRegime.is_variable_servicing),
    intervals: asArr(firstRegime.service_intervals)
      .map((i) => ({
        name: asStr(i.service_name) ?? 'Scheduled Service',
        intervalMiles: asInt(i.service_interval_miles),
        intervalMonths: asInt(i.service_interval_months),
      })),
    scheduleSteps: asArr(firstRegime.service_schedule)
      .slice(0, 12)
      .map((s) => ({
        miles: asInt(s.service_miles),
        months: asInt(s.service_months),
        partsCostExVatGbp: asNum(s.parts_cost_gbp_ex_vat),
        labourHours: asNum(s.standard_repair_time_hours),
        labourCostExVatGbp: asNum(s.standard_repair_time_cost_gbp_ex_vat),
      })),
  };
}

export function mapSolifiSmrBudget(
  result: Record<string, unknown>,
  termMonths: number,
  milesPerAnnum: number,
): SolifiSmrBudgetData {
  return {
    termMonths,
    milesPerAnnum,
    servicingGbp: asNum(result.servicing_budget_gbp),
    repairsGbp: asNum(result.repairs_budget_gbp),
    tyresGbp: asNum(result.tyre_budget_gbp),
    motGbp: asNum(result.mot_budget_gbp),
    inspectionGbp: asNum(result.inspection_budget_gbp),
    totalBudgetGbp: asNum(result.total_budget_gbp),
    pencePerMile: asNum(result.pence_per_mile),
    isInterpolated: Boolean(result.is_interpolated),
    isExtrapolated: Boolean(result.is_extrapolated),
  };
}

export function mapSolifiFuelCost(
  result: Record<string, unknown>,
  milesPerAnnum: number,
): SolifiFuelCostData {
  return {
    milesPerAnnum: asInt(result.miles_per_annum) ?? milesPerAnnum,
    pencePerMile: asNum(result.pence_per_mile),
    annualFuelCostGbp: asNum(result.total_fuel_cost_per_annum),
  };
}

export function mapAutoPredictLifespan(result: Record<string, unknown>): AutoPredictLifespanData {
  return {
    yearsLeftPrediction: asNum(result.years_left_prediction),
    predictionText: asStr(result.prediction_string),
    oneYearSurvivalPct: asNum(result.one_year_prediction),
  };
}

export function mapAnnualRoadTax(result: Record<string, unknown>): AnnualRoadTaxData {
  return {
    firstYearRflGbp: asNum(result['12_month_rfl_y1']),
    annualRflGbp: asNum(result['12_month_rfl']),
    annualRflPremiumGbp: asNum(result['12_month_rfl_premium']),
    isPremiumSupplementApplicable: Boolean(result.is_premium),
    co2Gkm: asInt(result.co2_gkm),
  };
}
