export type AppScreen = 'capture' | 'dossier' | 'history';

export type DossierTab = 'summary' | 'timeline' | 'mot' | 'osint' | 'photos' | 'copilot';

export type PlanTier = 'free' | 'buyer_pass' | 'trade_pro';

export type ApiMode = 'live' | 'mock';

export type PipelineStageStatus =
  | 'idle'
  | 'pending'
  | 'running'
  | 'success'
  | 'partial'
  | 'error';

/** Stage A: Multi-Plate AI Vision Extraction */
export interface ExtractedPlate {
  rawText: string;
  normalised: string;
  formatted: string;
  confidence: number;
  vehicleHint: string;
  ambiguousChars: boolean;
}

export interface PlateCandidate extends ExtractedPlate {
  id: string;
  confirmed: boolean;
  source: 'camera' | 'upload' | 'paste' | 'manual' | 'demo';
  sourceImageName?: string;
}

export interface ExtractPlatesRequest {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface ExtractPlatesResponse {
  plates: ExtractedPlate[];
  model?: string;
  processingMs?: number;
}

/** Stage B: DVLA Vehicle Enquiry Service (VES) */
export interface DvlaVehicleRecord {
  registrationNumber: string;
  make: string;
  colour: string;
  fuelType: string;
  engineCapacity?: number;
  yearOfManufacture: number;
  monthOfFirstRegistration?: string;
  taxStatus: 'Taxed' | 'Untaxed' | 'SORN' | 'Not Taxed for on Road Use' | string;
  taxDueDate?: string;
  motStatus: 'Valid' | 'Not valid' | 'No details held by DVLA' | 'No results returned' | string;
  motExpiryDate?: string;
  dateOfLastV5CIssued?: string;
  markedForExport: boolean;
  wheelplan?: string;
  co2Emissions?: number;
  euroStatus?: string;
  typeApproval?: string;
  revenueWeight?: number;
}

/** Stage B: DVSA MOT History API */
export type MotDefectType =
  | 'DANGEROUS'
  | 'MAJOR'
  | 'MINOR'
  | 'ADVISORY'
  | 'PRS'
  | 'USER ENTERED';

export interface MotDefect {
  text: string;
  type: MotDefectType;
  dangerous: boolean;
}

export interface MotTestRecord {
  completedDate: string;
  testResult: 'PASSED' | 'FAILED';
  expiryDate?: string;
  odometerValue?: number;
  odometerUnit?: 'MI' | 'KM';
  odometerResultType?: 'READ' | 'UNREADABLE' | 'NO_ODOMETER';
  motTestNumber?: string;
  defects: MotDefect[];
}

export interface DvsaMotHistoryRecord {
  registration: string;
  make: string;
  model: string;
  firstUsedDate?: string;
  fuelType?: string;
  primaryColour?: string;
  motTests: MotTestRecord[];
}

/** Automated Red-Flag & Anomaly Engine */
export type RedFlagSeverity = 'critical' | 'warning' | 'info';

export type RedFlagCode =
  | 'MILEAGE_DISCREPANCY'
  | 'RECENT_V5C_CHANGE'
  | 'EXPORT_MARKER'
  | 'UNTAXED_OR_SORN'
  | 'EXPIRED_MOT'
  | 'RECURRING_CORROSION';

export interface RedFlagAlert {
  id: string;
  code: RedFlagCode;
  severity: RedFlagSeverity;
  title: string;
  detail: string;
  metric?: string;
}

export interface SourceError {
  source: 'dvla' | 'dvsa' | 'osint' | 'ocr' | 'salvage' | 'provenance';
  message: string;
  statusCode?: number;
  retryable?: boolean;
}

export type SupplierCheckStatus =
  | 'verified_clear'
  | 'verified_adverse'
  | 'partial'
  | 'unavailable'
  | 'supplier_timeout'
  | 'invalid_response'
  | 'not_performed';

export interface SupplierProvenanceMeta {
  provider: string;
  endpoint: string;
  retrievedAt: string;
  sourceRef?: string | null;
  cached: boolean;
  schemaValid: boolean;
}

export interface VehicleLookupResponse {
  vrm: string;
  normalisedVrm: string;
  dvla: DvlaVehicleRecord | null;
  dvsa: DvsaMotHistoryRecord | null;
  redFlags: RedFlagAlert[];
  errors: SourceError[];
  checkStatuses?: {
    dvla: SupplierCheckStatus;
    dvsa: SupplierCheckStatus;
  };
  isDemoData?: boolean;
  fetchedAt: string;
}

export interface VehicleLookupBatchResponse {
  results: VehicleLookupResponse[];
  fetchedAt: string;
}

/** Stage C: Deep Internet & Photo OSINT */
export type OsintCategory =
  | 'Forum Mention'
  | 'Salvage Auction'
  | 'Retail / Enthusiast Auction'
  | 'Salvage / Auction'
  | 'For Sale Listing'
  | 'Spotted / Social'
  | 'News / Registry';

export type OsintAdvertStatus =
  | 'For Sale'
  | 'Historical / Sold'
  | 'Enthusiast / Retail Auction'
  | 'Salvage Auction'
  | 'Salvage / Auction';

export type OsintQueryBucket =
  | 'exact_web'
  | 'uk_forums'
  | 'auctions_salvage'
  | 'sales_adverts'
  | 'image_search';

export interface OsintAdvert {
  id: string;
  title: string;
  platform: string;
  url: string;
  lotNumber?: string;
  price?: string;
  mileage?: string;
  status: OsintAdvertStatus;
  snippet: string;
  publishedDate?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  relevanceScore: number;
  sourceNote?: string;
}

export interface OsintSighting {
  id: string;
  title: string;
  sourceDomain: string;
  url: string;
  date?: string;
  snippet: string;
  category: OsintCategory;
  imageUrl?: string;
  thumbnailUrl?: string;
  relevanceScore: number;
  sourceNote?: string;
}

export interface OsintWebMention {
  id: string;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publishedDate?: string;
  category: OsintCategory;
  relevanceScore: number;
  queryBucket: Exclude<OsintQueryBucket, 'image_search'>;
  imageUrl?: string;
  thumbnailUrl?: string;
  sourceNote?: string;
}

export type PhotoOcrStatus =
  | 'exact_plate_match'
  | 'partial_plate_match'
  | 'vehicle_visual_match'
  | 'unverified';

export interface OsintPhotoResult {
  id: string;
  title: string;
  thumbnailUrl?: string;
  imageUrl: string;
  sourceUrl: string;
  sourceDomain: string;
  domain: string;
  ocrStatus: PhotoOcrStatus;
  detectedPlates: string[];
  confidence: number;
  visualSummary?: string;
  fetchedFrom?: 'full' | 'thumbnail';
  width?: number;
  height?: number;
}

export type FaultSeverity = 'High' | 'Medium' | 'Low';

export interface KnownModelFault {
  component: string;
  symptom_to_check: string;
  severity: FaultSeverity;
  est_uk_repair_cost_gbp: string;
}

export interface PhysicalInspectionChecklist {
  cold_start_and_engine: string[];
  test_drive_and_gearbox: string[];
  bodywork_and_underside: string[];
  paperwork_and_electronics: string[];
}

export interface PremiumFullBuyingGuide {
  verdict_headline: string;
  mileage_and_service_status: string;
  mot_pattern_analysis: string;
  known_model_faults: KnownModelFault[];
  physical_inspection_checklist: PhysicalInspectionChecklist;
  negotiation_leverage: string[];
  seller_questions?: string[];
  recommended_actions?: string[];
  asking_price_assessment?: string;
}

export interface VehicleOsintRequest {
  vrm: string;
  includeFullGuide?: boolean;
  vehicleContext?: {
    make?: string;
    model?: string;
    colour?: string;
    yearOfManufacture?: number;
    engineCapacity?: number;
    fuelType?: string;
    currentMileage?: number;
    latestMotDate?: string;
    motHistorySummary?: string;
    enhancedSummary?: string;
  };
}

export interface VehicleOsintResponse {
  vrm: string;
  normalisedVrm: string;
  discoveredVin?: string;
  executiveSummary: string;
  top_3_checks: string[];
  premium_full_guide: PremiumFullBuyingGuide | null;
  guide_cached?: boolean;
  adverts: OsintAdvert[];
  sightings: OsintSighting[];
  mentions: OsintWebMention[];
  photos: OsintPhotoResult[];
  rawCounts: {
    organicConsidered: number;
    organicRetained: number;
    advertsFound: number;
    sightingsFound: number;
    imagesFound: number;
  };
  errors: SourceError[];
  isDemoData?: boolean;
  fetchedAt: string;
}

export type VehicleOsintResult = VehicleOsintResponse;

/** Stage D: One Auto API SalvageGuide (/carguide/salvagecheck/v2) */
export interface SalvageRecord {
  recordId: number | string;
  lotDesc: string | null;
  lotDate: string | null;
  mileage: number | null;
  location: string | null;
  primaryDamage: string | null;
  secondaryDamage: string | null;
  externalImageUrls: string[];
}

export interface SalvageCheckResponse {
  success: boolean;
  vrm: string;
  cached: boolean;
  salvageFound: boolean;
  records: SalvageRecord[];
  checkStatus?: SupplierCheckStatus;
  provenanceMeta?: SupplierProvenanceMeta;
  checkedAt?: string;
  sandboxMode?: boolean;
  isDemoData?: boolean;
  creditRefunded?: boolean;
  error?: string;
}

/** Stage E: One Auto API — Experian AutoCheck Provenance + Auto Trader Valuation */
export interface ProvenanceFinanceItem {
  agreementNumber: string | null;
  financeType: string | null;
  financeCompany: string | null;
  contactNumber: string | null;
  startDate: string | null;
  termMonths: number | null;
  vehicleDesc: string | null;
}

export interface ProvenanceStolenItem {
  isStolen: boolean;
  dateReported: string | null;
  policeForce: string | null;
  contactNumber: string | null;
}

export interface ProvenanceWriteOffItem {
  category: string | null;
  categoryDesc: string | null;
  vehicleStatus: string | null;
  dateOfLoss: string | null;
  dateOfMiaftrEntry: string | null;
  causeOfDamage: string | null;
  damageLocations: string[];
  insurerName: string | null;
  theftIndicator: string | null;
}

export interface ProvenanceHighRiskItem {
  highRiskType: string | null;
  dateOfInterest: string | null;
  companyName: string | null;
  contactNumber: string | null;
  extraInfo: string | null;
}

export interface ProvenancePlateTransfer {
  transferDate: string | null;
  previousVrm: string | null;
  currentVrm: string | null;
  transferType: string | null;
}

export interface ProvenanceKeeperChange {
  previousKeepersCount: number | null;
  lastKeeperChangeDate: string | null;
}

export interface ProvenanceColourChange {
  dateChanged: string | null;
  previousColour: string | null;
}

export interface VehicleProvenanceData {
  dateLastUpdated: string | null;
  vin: string | null;
  manufacturer: string | null;
  model: string | null;
  transmission: string | null;
  gears: number | null;
  seats: number | null;
  registrationDate: string | null;
  manufacturedYear: number | null;
  isScrapped: boolean;
  scrappedDate: string | null;
  certificateOfDestructionIssued: boolean;
  isExported: boolean;
  wasExported: boolean;
  exportedDate: string | null;
  isImported: boolean;
  importedDate: string | null;
  isNonEuImport: boolean;
  currentColour: string | null;
  originalColour: string | null;
  colourChangesCount: number;
  colourChanges: ProvenanceColourChange[];
  keeperChangesCount: number;
  keeperChanges: ProvenanceKeeperChange[];
  v5cIssueDates: string[];
  plateTransfersCount: number;
  plateTransfers: ProvenancePlateTransfer[];
  financeCount: number;
  financeItems: ProvenanceFinanceItem[];
  stolenCount: number;
  stolenItems: ProvenanceStolenItem[];
  writeOffCount: number;
  writeOffItems: ProvenanceWriteOffItem[];
  highRiskCount: number;
  highRiskItems: ProvenanceHighRiskItem[];
  previousSearchCount: number;
}

export interface VehicleValuationData {
  provider: 'Auto Trader' | 'Brego';
  vehicleDesc: string | null;
  mileageUsed: number;
  mileageAssumed?: boolean;
  retailValuation: number | null;
  privateValuation: number | null;
  partExchangeValuation: number | null;
  tradeValuation: number | null;
}

export interface VehicleProvenanceResponse {
  success: boolean;
  vrm: string;
  cached: boolean;
  sandboxMode?: boolean;
  sandboxBlockedRealPlate?: boolean;
  isDemoData?: boolean;
  provenance: VehicleProvenanceData | null;
  valuation: VehicleValuationData | null;
  checkStatuses?: {
    finance: SupplierCheckStatus;
    stolen: SupplierCheckStatus;
    writeOff: SupplierCheckStatus;
    scrapped: SupplierCheckStatus;
    highRisk: SupplierCheckStatus;
    valuation: SupplierCheckStatus;
  };
  provenanceMeta?: {
    provenance?: SupplierProvenanceMeta;
    valuation?: SupplierProvenanceMeta;
  };
  creditRefunded?: boolean;
  errors: string[];
  checkedAt?: string;
  error?: string;
}

export type RetailStreamStatus =
  | SupplierCheckStatus
  | 'pending'
  | 'unsupported_ev';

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

/** Stage F: B2C Retail Enhanced One Auto Intelligence Bundle */
export interface RetailEnhancedResponse {
  success: boolean;
  vrm: string;
  cached: boolean;
  sandboxMode?: boolean;
  isDemoData?: boolean;
  isElectricVehicle: boolean;
  solifiIdsCode: string | null;
  independentMileage: IndependentMileageObservation[];
  taxiHistory: TaxiHistoryData | null;
  recalls: CombinedRecallData | null;
  serviceHistory: ManufacturerServiceHistoryData | null;
  historicalAdverts: HistoricalAdvertItem[];
  bregoValuations: BregoCombinedValuationData | null;
  desirability: BregoDesirabilityRegion[];
  comparables: ComparableAdvertItem[];
  technicalSpec: SolifiTechnicalSpecData | null;
  standardEquipment: SolifiStandardEquipmentItem[];
  serviceSchedule: SolifiServiceScheduleData | null;
  smrBudget: SolifiSmrBudgetData | null;
  fuelCost: SolifiFuelCostData | null;
  predictedLifespan: AutoPredictLifespanData | null;
  annualRoadTax: AnnualRoadTaxData | null;
  streamStatuses: Record<string, RetailStreamStatus>;
  errors: string[];
  checkedAt: string;
}

/** Active Batch Queue & Local History */
export interface ScanBatchItem {
  id: string;
  candidate: PlateCandidate;
  stages: {
    ocr: PipelineStageStatus;
    vehicle: PipelineStageStatus;
    osint: PipelineStageStatus;
    salvage: PipelineStageStatus;
    provenance: PipelineStageStatus;
    enhanced?: PipelineStageStatus;
  };
  vehicleData: VehicleLookupResponse | null;
  osintData: VehicleOsintResponse | null;
  quickTop3Checks?: string[];
  salvageData: SalvageCheckResponse | null;
  salvageError: string | null;
  provenanceData: VehicleProvenanceResponse | null;
  provenanceError: string | null;
  enhancedData?: RetailEnhancedResponse | null;
  enhancedError?: string | null;
  errors: SourceError[];
  startedAt: string;
  completedAt?: string;
}

export interface ScanHistoryEntry {
  id: string;
  cloudReportId?: string;
  isPaid?: boolean;
  vrm: string;
  normalisedVrm: string;
  scannedAt: string;
  make: string;
  model: string;
  colour: string;
  yearOfManufacture?: number;
  vehicleData: VehicleLookupResponse | null;
  osintData: VehicleOsintResponse | null;
  salvageData?: SalvageCheckResponse | null;
  provenanceData?: VehicleProvenanceResponse | null;
  enhancedData?: RetailEnhancedResponse | null;
  redFlagCount: number;
  criticalFlagCount: number;
  source: PlateCandidate['source'];
}

export interface OptimisedImageResult {
  base64: string;
  dataUrl: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  originalBytes: number;
  optimisedBytes: number;
  durationMs: number;
  fileName: string;
}
