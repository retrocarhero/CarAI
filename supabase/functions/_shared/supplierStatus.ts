/**
 * Strict supplier verification status taxonomy, payload schema validators,
 * provenance metadata builders, and AI prompt-injection sanitisation helpers.
 *
 * Core rule: A missing, malformed, partial, or failed supplier response must
 * NEVER be interpreted or represented as `verified_clear`.
 */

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

export interface SalvageValidationResult {
  valid: boolean;
  status: SupplierCheckStatus;
  salvageFound: boolean;
  rawRecords: unknown[];
  reason?: string;
}

/**
 * Validates One Auto API SalvageGuide JSON responses strictly.
 * Rejects HTTP 200 responses that lack `success === true`, lack a `result` object,
 * contain an embedded `result.error`, or omit explicit boolean/array confirmation.
 */
export function validateSalvageGuidePayload(
  rawPayload: unknown,
): SalvageValidationResult {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return {
      valid: false,
      status: 'invalid_response',
      salvageFound: false,
      rawRecords: [],
      reason: 'SalvageGuide returned a non-object or empty JSON payload.',
    };
  }

  const obj = rawPayload as Record<string, unknown>;
  if (obj.success !== true) {
    const errMsg =
      (typeof obj.error === 'string' && obj.error) ||
      (typeof obj.message === 'string' && obj.message) ||
      'SalvageGuide returned success=false.';
    return {
      valid: false,
      status: 'invalid_response',
      salvageFound: false,
      rawRecords: [],
      reason: errMsg,
    };
  }

  if (!obj.result || typeof obj.result !== 'object' || Array.isArray(obj.result)) {
    return {
      valid: false,
      status: 'invalid_response',
      salvageFound: false,
      rawRecords: [],
      reason: 'SalvageGuide response missing structured result object.',
    };
  }

  const result = obj.result as Record<string, unknown>;
  if (typeof result.error === 'string' && result.error.trim().length > 0) {
    return {
      valid: false,
      status: 'unavailable',
      salvageFound: false,
      rawRecords: [],
      reason: result.error.trim(),
    };
  }

  const hasFoundFlag = typeof result.salvage_auction_record_found === 'boolean';
  const recordsRaw =
    result.salvage_auction_records ?? result.salvageAuctionRecords;
  const hasRecordsArray = Array.isArray(recordsRaw);

  if (!hasFoundFlag && !hasRecordsArray) {
    return {
      valid: false,
      status: 'invalid_response',
      salvageFound: false,
      rawRecords: [],
      reason:
        'SalvageGuide response omitted both salvage_auction_record_found and salvage_auction_records; cannot assume clear.',
    };
  }

  const records = hasRecordsArray ? recordsRaw : [];
  const salvageFound = records.length > 0 || result.salvage_auction_record_found === true;

  // Guard against contradictory payload: flag=true with 0 records is still adverse/partial, NEVER clear
  if (result.salvage_auction_record_found === true && records.length === 0) {
    return {
      valid: true,
      status: 'verified_adverse',
      salvageFound: true,
      rawRecords: [],
    };
  }

  return {
    valid: true,
    status: salvageFound ? 'verified_adverse' : 'verified_clear',
    salvageFound,
    rawRecords: records,
  };
}

export interface ExperianValidationResult {
  valid: boolean;
  status: SupplierCheckStatus;
  reason?: string;
}

/**
 * Validates Experian AutoCheck v3 payload before allowing any domain (finance, stolen,
 * write-off, scrapped, high-risk) to be marked `verified_clear`.
 */
export function validateExperianAutoCheckPayload(
  rawPayload: unknown,
): ExperianValidationResult {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return { valid: false, status: 'invalid_response', reason: 'Experian AutoCheck returned malformed JSON.' };
  }

  const obj = rawPayload as Record<string, unknown>;
  if (obj.success !== true) {
    const errMsg =
      (typeof obj.error === 'string' && obj.error) ||
      (typeof obj.message === 'string' && obj.message) ||
      'Experian AutoCheck returned success=false.';
    return { valid: false, status: 'invalid_response', reason: errMsg };
  }

  if (!obj.result || typeof obj.result !== 'object' || Array.isArray(obj.result)) {
    return { valid: false, status: 'invalid_response', reason: 'Experian AutoCheck missing result object.' };
  }

  const result = obj.result as Record<string, unknown>;
  if (typeof result.error === 'string' && result.error.trim()) {
    return { valid: false, status: 'unavailable', reason: result.error.trim() };
  }

  // Must carry at least one canonical Experian vehicle or bureau check indicator
  const hasCanonicalField =
    typeof result.vehicle_identification_number === 'string' ||
    typeof result.dvla_manufacturer_desc === 'string' ||
    typeof result.finance_data_qty === 'number' ||
    typeof result.stolen_vehicle_data_qty === 'number' ||
    typeof result.condition_data_qty === 'number' ||
    Array.isArray(result.finance_data_items) ||
    Array.isArray(result.stolen_vehicle_data_items) ||
    Array.isArray(result.condition_data_items);

  if (!hasCanonicalField) {
    return {
      valid: false,
      status: 'invalid_response',
      reason: 'Experian AutoCheck result lacked canonical vehicle/provenance fields; cannot assume clear.',
    };
  }

  return { valid: true, status: 'verified_clear' };
}

/**
 * Derives explicit per-check statuses for an Experian AutoCheck result object,
 * distinguishing verified clear, verified adverse, and missing/partial fields.
 */
export function buildExperianCheckStatuses(result: Record<string, unknown> | null, fallbackFailureStatus: SupplierCheckStatus): {
  finance: SupplierCheckStatus;
  stolen: SupplierCheckStatus;
  writeOff: SupplierCheckStatus;
  scrapped: SupplierCheckStatus;
  highRisk: SupplierCheckStatus;
} {
  if (!result) {
    return {
      finance: fallbackFailureStatus,
      stolen: fallbackFailureStatus,
      writeOff: fallbackFailureStatus,
      scrapped: fallbackFailureStatus,
      highRisk: fallbackFailureStatus,
    };
  }

  const resolveListCheck = (qtyKey: string, itemsKey: string): SupplierCheckStatus => {
    const qty = typeof result[qtyKey] === 'number' ? (result[qtyKey] as number) : null;
    const items = Array.isArray(result[itemsKey]) ? (result[itemsKey] as unknown[]) : null;
    if (qty === null && items === null) return 'partial';
    const count = Math.max(qty ?? 0, items?.length ?? 0);
    return count > 0 ? 'verified_adverse' : 'verified_clear';
  };

  const scrappedStatus: SupplierCheckStatus =
    typeof result.is_scrapped === 'boolean' || typeof result.certificate_of_destruction_issued === 'boolean'
      ? result.is_scrapped === true || result.certificate_of_destruction_issued === true
        ? 'verified_adverse'
        : 'verified_clear'
      : 'partial';

  return {
    finance: resolveListCheck('finance_data_qty', 'finance_data_items'),
    stolen: resolveListCheck('stolen_vehicle_data_qty', 'stolen_vehicle_data_items'),
    writeOff: resolveListCheck('condition_data_qty', 'condition_data_items'),
    scrapped: scrappedStatus,
    highRisk: resolveListCheck('high_risk_data_qty', 'high_risk_data_items'),
  };
}

/**
 * Neutralises potential prompt-injection directives inside untrusted third-party
 * advert copy, web snippets, or MOT text before inserting them into LLM prompts.
 */
export function sanitizeUntrustedPromptText(raw: string | null | undefined, maxLen = 4000): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/<\/?untrusted_external_data>/gi, '')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, maxLen);
}

export function wrapUntrustedExternalData(label: string, raw: string | null | undefined, maxLen = 4000): string {
  const safe = sanitizeUntrustedPromptText(raw, maxLen);
  return `<untrusted_external_data source="${label}">\n${safe || '(none supplied)'}\n</untrusted_external_data>`;
}
