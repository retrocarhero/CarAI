export function normaliseVrm(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function formatUkVrm(input: string): string {
  const clean = normaliseVrm(input);
  if (!clean) return '';

  if (/^[A-Z]{2}\d{2}[A-Z]{3}$/.test(clean)) {
    return `${clean.slice(0, 4)} ${clean.slice(4)}`;
  }

  const prefixMatch = clean.match(/^([A-Z]\d{1,3})([A-Z]{3})$/);
  if (prefixMatch?.[1] && prefixMatch[2]) {
    return `${prefixMatch[1]} ${prefixMatch[2]}`;
  }

  const suffixMatch = clean.match(/^([A-Z]{3})(\d{1,3}[A-Z])$/);
  if (suffixMatch?.[1] && suffixMatch[2]) {
    return `${suffixMatch[1]} ${suffixMatch[2]}`;
  }

  const niMatch = clean.match(/^([A-Z]{2,3})(\d{1,4})$/);
  if (niMatch?.[1] && niMatch[2]) {
    return `${niMatch[1]} ${niMatch[2]}`;
  }

  const datelessNumFirst = clean.match(/^(\d{1,4})([A-Z]{1,3})$/);
  if (datelessNumFirst?.[1] && datelessNumFirst[2]) {
    return `${datelessNumFirst[1]} ${datelessNumFirst[2]}`;
  }

  if (clean.length >= 5) {
    return `${clean.slice(0, clean.length - 3)} ${clean.slice(clean.length - 3)}`;
  }

  return clean;
}

export function isValidUkVrm(input: string): boolean {
  const clean = normaliseVrm(input);
  return clean.length >= 2 && clean.length <= 8 && /[A-Z0-9]+/.test(clean);
}

export function hasAmbiguousChars(input: string): boolean {
  const clean = normaliseVrm(input);
  return /[0O1I8B5S2Z]/.test(clean);
}

/**
 * Maps standard UK number plate OCR lookalike pairs to a canonical form:
 * 0/O -> 0, 1/I -> 1, 8/B -> 8, 5/S -> 5, 2/Z -> 2
 */
export function toOcrCanonicalVrm(input: string): string {
  return normaliseVrm(input)
    .replace(/O/g, '0')
    .replace(/I/g, '1')
    .replace(/B/g, '8')
    .replace(/S/g, '5')
    .replace(/Z/g, '2');
}

/**
 * Returns true if `detected` matches `target` exactly or differs ONLY on standard
 * UK OCR lookalike pairs (0/O, 1/I, 8/B, 5/S, 2/Z) with at most 2 lookalike swaps.
 */
export function isExactOrLookalikePlateMatch(detected: string, target: string): boolean {
  const cleanDetected = normaliseVrm(detected);
  const cleanTarget = normaliseVrm(target);
  if (!cleanDetected || !cleanTarget) return false;
  if (cleanDetected === cleanTarget) return true;
  if (cleanDetected.length !== cleanTarget.length) return false;
  if (toOcrCanonicalVrm(cleanDetected) !== toOcrCanonicalVrm(cleanTarget)) return false;

  let diffCount = 0;
  for (let i = 0; i < cleanTarget.length; i += 1) {
    if (cleanDetected[i] !== cleanTarget[i]) diffCount += 1;
  }
  return diffCount <= 2;
}

/**
 * Returns true if a partially occluded/low-res read (>=3 chars) aligns with the target plate.
 */
export function isPartialPlateMatch(detected: string, target: string): boolean {
  const canonDetected = toOcrCanonicalVrm(detected);
  const canonTarget = toOcrCanonicalVrm(target);
  if (canonDetected.length < 3 || canonTarget.length < 4) return false;
  if (canonDetected === canonTarget) return true;
  if (canonTarget.includes(canonDetected) && canonDetected.length >= 4) return true;
  if (
    canonDetected.length === canonTarget.length &&
    countMatchingPositions(canonDetected, canonTarget) >= canonTarget.length - 1
  ) {
    return true;
  }
  return false;
}

function countMatchingPositions(a: string, b: string): number {
  let matches = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    if (a[i] === b[i]) matches += 1;
  }
  return matches;
}

/**
 * Returns true when at least one full-length plate (>=5 chars) was read in the photo
 * and NONE of the detected plates match (exact, lookalike, or partial) the target VRM.
 */
export function hasConflictingPlate(detectedPlates: string[], target: string): boolean {
  const cleaned = detectedPlates.map(normaliseVrm).filter((p) => p.length >= 4);
  if (cleaned.length === 0) return false;
  const anyMatches = cleaned.some(
    (p) => isExactOrLookalikePlateMatch(p, target) || isPartialPlateMatch(p, target),
  );
  if (anyMatches) return false;
  return cleaned.some((p) => p.length >= 5);
}
