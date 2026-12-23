/**
 * Strict server-side TypeScript contracts shared across PlateIntel Edge Functions.
 */

/** Stage A: Extract Plates */
export interface ExtractPlatesRequest {
  imageBase64: string;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface ExtractedPlate {
  rawText: string;
  normalised: string;
  formatted: string;
  confidence: number;
  vehicleHint: string;
  ambiguousChars: boolean;
}

export interface ExtractPlatesResponse {
  plates: ExtractedPlate[];
  model: string;
  processingMs: number;
}

/** Stage B: DVLA VES + DVSA MOT */
export interface DvlaVehicleRecord {
  registrationNumber: string;
  make: string;
  colour: string;
  fuelType: string;
  engineCapacity?: number;
  yearOfManufacture: number;
  monthOfFirstRegistration?: string;
  taxStatus: string;
  taxDueDate?: string;
  motStatus: string;
  motExpiryDate?: string;
  dateOfLastV5CIssued?: string;
  markedForExport: boolean;
  wheelplan?: string;
  co2Emissions?: number;
  euroStatus?: string;
  typeApproval?: string;
  revenueWeight?: number;
}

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
  source: 'dvla' | 'dvsa' | 'osint' | 'ocr';
  message: string;
  statusCode?: number;
}

export interface VehicleLookupSingleRequest {
  vrm: string;
}

export interface VehicleLookupBatchRequest {
  vrms: string[];
}

export type VehicleLookupRequest =
  | VehicleLookupSingleRequest
  | VehicleLookupBatchRequest;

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
  fetchedAt: string;
}

export interface VehicleLookupBatchResponse {
  results: VehicleLookupResponse[];
  fetchedAt: string;
}

/** Stage C: Deep Web & Photo OSINT */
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
  fetchedAt: string;
}

export type VehicleOsintResult = VehicleOsintResponse;

/** Stage D: One Auto API SalvageGuide (/carguide/salvagecheck) */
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

export interface SalvageCheckRequest {
  vrm: string;
  vin?: string;
  make?: string;
  yearOfManufacture?: number;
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
  creditRefunded?: boolean;
  error?: string;
}

// ============================================================================
// One Auto API — Experian AutoCheck (Provenance) + Auto Trader Valuation
// ============================================================================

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

export interface VehicleProvenanceRequest {
  vrm: string;
  currentMileage?: number;
  vin?: string;
  make?: string;
  yearOfManufacture?: number;
  forceLive?: boolean;
  /** Optional valuation provider preference; B2C retail & B2B trade both default to Brego unless Auto Trader is explicitly licensed. */
  valuationProvider?: 'autotrader' | 'brego';
  /** When true, skips calling valuation in vehicle-provenance because vehicle-retail-enhanced fetches Brego combined current & future valuations once. */
  skipValuation?: boolean;
}

export interface VehicleProvenanceResponse {
  success: boolean;
  vrm: string;
  cached: boolean;
  sandboxMode?: boolean;
  sandboxBlockedRealPlate?: boolean;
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

/** External API Shapes */
export interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  error?: {
    code?: number;
    message?: string;
  };
}

export interface SerperOrganicItem {
  title?: string;
  link?: string;
  snippet?: string;
  date?: string;
  position?: number;
}

export interface SerperSearchResponse {
  organic?: SerperOrganicItem[];
}

export interface SerperImageItem {
  title?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  link?: string;
  source?: string;
  domain?: string;
  imageWidth?: number;
  imageHeight?: number;
}

export interface SerperImageResponse {
  images?: SerperImageItem[];
}
