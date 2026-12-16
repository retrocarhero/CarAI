/**
 * UK Vehicle Registration Mark (VRM) normalisation, formatting, and parsing utilities.
 * Supports current (AB12 CDE), prefix (A123 BCD), suffix (ABC 123D), Northern Ireland,
 * and dateless/cherished plate formats.
 */

export function normaliseVrm(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function formatUkVrm(input: string): string {
  const clean = normaliseVrm(input);
  if (!clean) return '';

  // Current style: AA11 AAA (e.g. AB12 CDE)
  if (/^[A-Z]{2}\d{2}[A-Z]{3}$/.test(clean)) {
    return `${clean.slice(0, 4)} ${clean.slice(4)}`;
  }

  // Prefix style: A123 AAA / A12 AAA / A1 AAA
  const prefixMatch = clean.match(/^([A-Z]\d{1,3})([A-Z]{3})$/);
  if (prefixMatch?.[1] && prefixMatch[2]) {
    return `${prefixMatch[1]} ${prefixMatch[2]}`;
  }

  // Suffix style: AAA 123A / AAA 12A / AAA 1A
  const suffixMatch = clean.match(/^([A-Z]{3})(\d{1,3}[A-Z])$/);
  if (suffixMatch?.[1] && suffixMatch[2]) {
    return `${suffixMatch[1]} ${suffixMatch[2]}`;
  }

  // Northern Ireland style: AAA 1234 / AA 1234
  const niMatch = clean.match(/^([A-Z]{2,3})(\d{1,4})$/);
  if (niMatch?.[1] && niMatch[2]) {
    return `${niMatch[1]} ${niMatch[2]}`;
  }

  // Dateless: 1234 AA or 123 AAA
  const datelessNumFirst = clean.match(/^(\d{1,4})([A-Z]{1,3})$/);
  if (datelessNumFirst?.[1] && datelessNumFirst[2]) {
    return `${datelessNumFirst[1]} ${datelessNumFirst[2]}`;
  }

  // Fallback split if length >= 5
  if (clean.length >= 5) {
    return `${clean.slice(0, clean.length - 3)} ${clean.slice(clean.length - 3)}`;
  }

  return clean;
}

export function isPlausibleUkVrm(input: string): boolean {
  const clean = normaliseVrm(input);
  return clean.length >= 2 && clean.length <= 8 && /[A-Z]/.test(clean) && /\d/.test(clean);
}

export function hasAmbiguousPlateChars(input: string): boolean {
  const clean = normaliseVrm(input);
  // 0/O, 1/I, 5/S, 8/B are the primary UK OCR confusion pairs
  return /[0O1I8B]/.test(clean) && clean.length >= 4;
}

/**
 * Parses single or comma/newline/semicolon-separated batch VRMs.
 * Example: "AB12 CDE, XY65 ZZZ\nYN67KXF" -> ["AB12CDE", "XY65ZZZ", "YN67KXF"]
 */
export function parseBatchVrmInput(raw: string): string[] {
  const tokens = raw
    .split(/[\n,;]+/)
    .map((segment) => normaliseVrm(segment.trim()))
    .filter((token) => token.length >= 2);

  return Array.from(new Set(tokens));
}

export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

/**
 * Splits a text snippet into highlighted and non-highlighted segments for both
 * spaced ("AB12 CDE") and compact ("AB12CDE") VRM occurrences.
 */
export function splitSnippetByVrm(snippet: string, vrm: string): HighlightSegment[] {
  const clean = normaliseVrm(vrm);
  const formatted = formatUkVrm(clean);
  if (!clean) return [{ text: snippet, highlighted: false }];

  const escapedFormatted = formatted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedClean = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern =
    escapedFormatted !== escapedClean
      ? new RegExp(`(${escapedFormatted}|${escapedClean})`, 'gi')
      : new RegExp(`(${escapedClean})`, 'gi');

  const parts = snippet.split(pattern);
  return parts
    .filter((part) => part.length > 0)
    .map((part) => ({
      text: part,
      highlighted: normaliseVrm(part) === clean,
    }));
}
