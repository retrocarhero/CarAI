import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  checkUserRateLimit,
  getSupabaseServerConfig,
  logApiUsage,
  requireAuthenticatedUser,
} from '../_shared/auth.ts';
import { checkVehiclePaidAccess, commitVehicleCreditUnlock } from '../_shared/entitlements.ts';
import { verifyInternalTradeReportCall } from '../_shared/trade.ts';
import {
  generateTop3Checks,
  getOrGeneratePremiumFullGuide,
} from '../_shared/buyingGuide.ts';
import type {
  GeminiGenerateContentResponse,
  OsintAdvert,
  OsintAdvertStatus,
  OsintCategory,
  OsintPhotoResult,
  OsintSighting,
  OsintWebMention,
  PhotoOcrStatus,
  PremiumFullBuyingGuide,
  SerperImageResponse,
  SerperSearchResponse,
  SourceError,
  VehicleOsintRequest,
  VehicleOsintResult,
} from '../_shared/types.ts';
import {
  formatUkVrm,
  hasConflictingPlate,
  isExactOrLookalikePlateMatch,
  isPartialPlateMatch,
  isValidUkVrm,
  normaliseVrm,
} from '../_shared/vrm.ts';

const SERPER_WEB_URL = 'https://google.serper.dev/search';
const SERPER_IMAGES_URL = 'https://google.serper.dev/images';
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const SCRAPE_TIMEOUT_MS = 3000;
const MAX_CRAWLED_PAGES = 4;
const MAX_PHOTOS_PER_PAGE = 3;
const MAX_HTML_BYTES = 180 * 1024; // 180 KB bounded HTML read
const IMAGE_FETCH_TIMEOUT_MS = 2500;
const MAX_IMAGE_BYTES = 700 * 1024; // 700 KB cap (falls back cleanly to Google thumbnailUrl)
const MAX_CANDIDATE_IMAGES = 12; // 2 memory-safe Vision batches of 6
const VISION_BATCH_SIZE = 6;

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface RawOrganicCandidate {
  id: string; // Deterministic: org_1, org_2, ...
  title: string;
  url: string;
  domain: string;
  platform: string;
  snippet: string;
  publishedDate?: string;
  queryBucket: OsintWebMention['queryBucket'];
  lotNumber?: string;
  extractedPrice?: string;
  extractedMileage?: string;
  inferredStatus: OsintAdvertStatus;
  isSalesDomain: boolean;
  isAuctionOrClassified: boolean;
  matchedByVin: boolean;
  sourceNote?: string;
  matchedImgId?: string;
  scrapedImages: string[];
}

interface RawImageCandidate {
  id: string; // Deterministic: img_1, img_2, ...
  title: string;
  imageUrl: string;
  thumbnailUrl?: string;
  sourceUrl: string;
  sourceDomain: string;
  width?: number;
  height?: number;
  priority: number;
  fromVerifiedVrmPage: boolean;
}

interface DownloadedCandidateImage {
  id: string;
  base64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  fetchedFrom: 'full' | 'thumbnail';
}

type VisionMatchType =
  | 'exact_plate_match'
  | 'partial_plate_match'
  | 'vehicle_visual_match'
  | 'no_match';

interface GeminiVisionItem {
  id: string;
  detectedPlates: string[];
  matchType: VisionMatchType;
  confidence: number;
  visualSummary: string;
}

interface GeminiVisionBatchResponse {
  results: GeminiVisionItem[];
}

interface GeminiStructuredOrganic {
  executiveSummary: string;
  adverts: Array<{
    orgId: string;
    imgId?: string;
    platform: string;
    lotNumber?: string;
    price?: string;
    mileage?: string;
    status: OsintAdvertStatus;
    relevanceScore: number;
  }>;
  sightings: Array<{
    orgId: string;
    imgId?: string;
    category: OsintCategory;
    relevanceScore: number;
  }>;
}

const VALID_CATEGORIES = new Set<OsintCategory>([
  'Forum Mention',
  'Salvage Auction',
  'Retail / Enthusiast Auction',
  'Salvage / Auction',
  'For Sale Listing',
  'Spotted / Social',
  'News / Registry',
]);

const VALID_ADVERT_STATUSES = new Set<OsintAdvertStatus>([
  'For Sale',
  'Historical / Sold',
  'Enthusiast / Retail Auction',
  'Salvage Auction',
  'Salvage / Auction',
]);

const VALID_VISION_MATCH_TYPES = new Set<VisionMatchType>([
  'exact_plate_match',
  'partial_plate_match',
  'vehicle_visual_match',
  'no_match',
]);

const OCR_SORT_RANK: Record<PhotoOcrStatus, number> = {
  exact_plate_match: 0,
  partial_plate_match: 1,
  vehicle_visual_match: 2,
  unverified: 3,
};

const TRACKING_PARAM_PATTERN = /^(utm_[a-z0-9_]+|fbclid|gclid|srsltid|mc_cid|mc_eid|igshid|ref_src)$/i;

const GENERIC_NOISE_DOMAINS =
  /(plates4less|number1plates|demonplates|regtransfers|swiftreg|click4reg|newreg|nationalnumbers|shutterstock|alamy|gettyimages|istockphoto|dreamstime|123rf|amazon\.|screwfix\.|toolstation\.|rs-online\.|dm-tools\.|ukplanettools\.|weverducre\.|archiproducts\.|aliexpress\.|temu\.|etsy\.|argos\.|diy\.com|wickes\.|ikea\.|wayfair\.|currys\.|johnlewis\.|reverb\.com|ritchiespecs\.|aviapages\.|verticalmag\.|airrifleshop\.)/i;

const COMPETITOR_REG_LOOKUP_DOMAINS =
  /(carcheck\.co\.uk|checkcardetails\.co\.uk|totalcarcheck\.co\.uk|carvertical\.com|vcheck\.uk|hpicheck\.com|mycarcheck\.com|rapidcarcheck\.co\.uk|vehiclecheck\.co\.uk|freecarcheck\.co\.uk|cazana\.com|regit\.cars|mot-history\.net|check-mot\.service\.gov\.uk|vehicleenquiry\.service\.gov\.uk|motorscan\.co\.uk|caranalytics\.co\.uk|instantcarcheck\.co\.uk|smartcarcheck\.uk|ukvehicledata\.co\.uk|platehunter\.co\.uk|checkmot\.com|carinfo\.co\.uk|knowyourcar\.co\.uk|carveto\.co\.uk|car-check\.co\.uk|vehicle-check\.co\.uk|motcheck\.org|fullcarcheck\.co\.uk|fuzzyreg\.co\.uk|theaa\.com\/vehicle-check|rac\.co\.uk\/buying-a-car\/vehicle-check|autoexpress\.co\.uk\/car-check|confused\.com\/car-check|moneysupermarket\.com)/i;

/**
 * Known login-walled / Cloudflare-hardened domains that should NEVER be raw-fetched;
 * rely strictly on Serper /search snippets + Serper /images thumbnails for these.
 */
const ANTI_BOT_NO_SCRAPE_DOMAINS =
  /(autotrader\.co\.uk|facebook\.com|fb\.watch|instagram\.com|motors\.co\.uk|tiktok\.com|twitter\.com|x\.com)/i;

const UK_SALES_PLATFORMS: Array<{ pattern: RegExp; name: string; isSalvage?: boolean }> = [
  { pattern: /autotrader\.co\.uk/i, name: 'Auto Trader' },
  { pattern: /facebook\.com\/marketplace/i, name: 'Facebook Marketplace' },
  { pattern: /carandclassic\.com/i, name: 'Car & Classic' },
  { pattern: /pistonheads\.com\/buy/i, name: 'PistonHeads Classifieds' },
  { pattern: /collectingcars\.com/i, name: 'Collecting Cars', isSalvage: true },
  { pattern: /theclassicvaluer\.com/i, name: 'The Classic Valuer', isSalvage: true },
  { pattern: /classic\.com/i, name: 'CLASSIC.COM', isSalvage: true },
  { pattern: /manorparkclassics\.com/i, name: 'Manor Park Classics', isSalvage: true },
  { pattern: /ebay\.co\.uk/i, name: 'eBay Motors' },
  { pattern: /gumtree\.com/i, name: 'Gumtree' },
  { pattern: /motors\.co\.uk/i, name: 'Motors.co.uk' },
  { pattern: /copart\.co\.uk/i, name: 'Copart UK', isSalvage: true },
  { pattern: /synetiq\.co\.uk/i, name: 'Synetiq', isSalvage: true },
  { pattern: /iaai\.com/i, name: 'IAAI Salvage', isSalvage: true },
  { pattern: /salvagemarket\.co\.uk/i, name: 'Salvage Market', isSalvage: true },
  { pattern: /asm-autos\.co\.uk/i, name: 'ASM Auto Recycling', isSalvage: true },
  { pattern: /historics\.co\.uk/i, name: 'Historics Auctioneers', isSalvage: true },
  { pattern: /mathewsons\.co\.uk/i, name: 'Mathewsons Auctions', isSalvage: true },
  { pattern: /iconicauctioneers\.com/i, name: 'Iconic Auctioneers', isSalvage: true },
  { pattern: /silverstoneauctions\.com/i, name: 'Silverstone Auctions', isSalvage: true },
  { pattern: /bonhams\.com/i, name: 'Bonhams', isSalvage: true },
  { pattern: /handh\.co\.uk/i, name: 'H&H Classics', isSalvage: true },
  { pattern: /angliacarauctions\.co\.uk/i, name: 'Anglia Car Auctions', isSalvage: true },
  { pattern: /brightwells\.com/i, name: 'Brightwells', isSalvage: true },
  { pattern: /swva\.co\.uk/i, name: 'South Western Vehicle Auctions', isSalvage: true },
  { pattern: /barons-auctions\.com/i, name: 'Barons Auctions', isSalvage: true },
  { pattern: /cca-auctions\.com/i, name: 'Classic Car Auctions', isSalvage: true },
  { pattern: /rmsothebys\.com/i, name: 'RM Sotheby’s', isSalvage: true },
];

const UI_IMAGE_ASSET_PATTERN =
  /(logo|icon|avatar|banner|sprite|badge|flag|pixel|tracking|placeholder|spinner|loader|favicon|default-share|cookie|gdpr|visa|mastercard|trustpilot|social-share)/i;

function extractDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return 'unknown';
  }
}

/**
 * Deduplication URL normalizer that strips ONLY tracking parameters (utm_*, fbclid, gclid, etc.)
 * and preserves ALL path segments and functional query parameters (lot, id, page, etc.)
 * so distinct auction lots like `...?lot=1049` and `...?lot=2816` NEVER collapse.
 */
function normaliseUrlForDedup(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = '';

    const keptParams: Array<[string, string]> = [];
    for (const [key, value] of parsed.searchParams.entries()) {
      if (!TRACKING_PARAM_PATTERN.test(key)) {
        keptParams.push([key, value]);
      }
    }
    keptParams.sort(([ka, va], [kb, vb]) => ka.localeCompare(kb) || va.localeCompare(vb));

    const queryStr =
      keptParams.length > 0
        ? `?${keptParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`
        : '';
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.hostname.replace(/^www\./, '').toLowerCase()}${pathname.toLowerCase()}${queryStr}`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function detectPlatform(
  url: string,
  domain: string,
  titleSnippet = '',
): { platform: string; isSalesDomain: boolean; isSalvage: boolean; isAuctionOrClassified: boolean } {
  for (const entry of UK_SALES_PLATFORMS) {
    if (entry.pattern.test(url) || entry.pattern.test(domain)) {
      return {
        platform: entry.name,
        isSalesDomain: true,
        isSalvage: Boolean(entry.isSalvage),
        isAuctionOrClassified: true,
      };
    }
  }
  if (/pistonheads\.com/i.test(domain)) {
    const isBuy = /\/buy\//i.test(url);
    return {
      platform: 'PistonHeads',
      isSalesDomain: isBuy,
      isSalvage: false,
      isAuctionOrClassified: isBuy,
    };
  }
  if (/facebook\.com|fb\.watch/i.test(domain)) {
    const isMarketplace = /\/marketplace\//i.test(url);
    return {
      platform: isMarketplace ? 'Facebook Marketplace' : 'Facebook',
      isSalesDomain: isMarketplace,
      isSalvage: false,
      isAuctionOrClassified: isMarketplace,
    };
  }

  const hay = `${domain} ${url} ${titleSnippet}`.toLowerCase();
  const looksLikeAuction =
    /(auction|classic|lot[=\/\s#-]*\d+|catalogue|catalog|salvage|for-sale|for_sale|classified|motors|dealer|showroom)/i.test(
      hay,
    );

  return {
    platform: domain,
    isSalesDomain: false,
    isSalvage: /(auction|salvage|lot[=\/\s#-]*\d+)/i.test(hay),
    isAuctionOrClassified: looksLikeAuction,
  };
}

function detectSourceNote(url: string, domain: string): string | undefined {
  const lowerDomain = domain.toLowerCase();
  const lowerUrl = url.toLowerCase();
  if (
    lowerDomain.includes('fb.watch') ||
    (lowerDomain.includes('facebook.com') &&
      (/\/videos\//.test(lowerUrl) ||
        /\/watch\/?/.test(lowerUrl) ||
        /\/reel\//.test(lowerUrl) ||
        /[?&]v=/.test(lowerUrl)))
  ) {
    return 'Facebook wrapper — check page Photos tab or All Comments';
  }
  return undefined;
}

function containsExactFullVrm(text: string, normalisedVrm: string, formattedVrm: string): boolean {
  if (!text) return false;
  const upper = text.toUpperCase();
  const escFmt = formattedVrm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escNorm = normalisedVrm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const reFmt = new RegExp(`(^|[^A-Z0-9])${escFmt}([^A-Z0-9]|$)`);
  const reNorm = new RegExp(`(^|[^A-Z0-9])${escNorm}([^A-Z0-9]|$)`);
  return reFmt.test(upper) || reNorm.test(upper);
}

function matchesMakeOrModel(
  text: string,
  vehicleContext?: VehicleOsintRequest['vehicleContext'],
): boolean {
  if (!text || !vehicleContext) return false;
  const lower = text.toLowerCase();
  const make = vehicleContext.make?.trim().toLowerCase();
  const modelToken = vehicleContext.model?.trim().toLowerCase().split(/\s+/)[0];
  if (make && make.length >= 2 && lower.includes(make)) return true;
  if (modelToken && modelToken.length >= 2 && lower.includes(modelToken)) return true;
  return false;
}

function extractPriceFromText(text: string): string | undefined {
  // Match £14,995 or guide estimates like £8,000 - £10,000
  const rangeMatch = text.match(/£\s?\d{1,3}(?:,\d{3})+\s?[-–]\s?£?\s?\d{1,3}(?:,\d{3})+/);
  if (rangeMatch?.[0]) return rangeMatch[0].replace(/\s+/g, ' ').trim();

  const singleMatch = text.match(/£\s?\d{1,3}(?:,\d{3})*(?:\.\d{2})?|\b\d{1,3},\d{3}\s?GBP\b/i);
  return singleMatch?.[0]?.replace(/\s+/g, '').replace(/gbp/i, '').replace(/^(\d)/, '£$1');
}

function extractMileageFromText(text: string): string | undefined {
  const match = text.match(/\b(\d{1,3}(?:,\d{3})+|\d{2,3}k)\s?(?:miles?|mi)\b/i);
  return match?.[0]?.replace(/\s+/g, ' ').trim();
}

function extractLotNumber(text: string, url: string): string | undefined {
  const urlLot = url.match(/[?&](?:lot|lot_id|lotId|item)=([A-Za-z0-9_-]{1,12})/i);
  if (urlLot?.[1]) return `Lot ${urlLot[1]}`;

  const pathLot = url.match(/\/lot[-_/]?(\d{1,10})(?:\/|$|-)/i);
  if (pathLot?.[1]) return `Lot ${pathLot[1]}`;

  const textLot = text.match(/\bLot\s?#?(\d{1,8}[A-Z]?)\b/i);
  if (textLot?.[1]) return `Lot ${textLot[1]}`;

  return undefined;
}

/**
 * Extracts a valid 17-character ISO 3779 VIN/chassis number (no I, O, Q)
 * when present in a VRM-matched organic snippet/title (e.g. WBSCK920X0LB06104).
 */
function extractVinFromText(text: string): string | undefined {
  const matches = text.toUpperCase().match(/\b[A-HJ-NPR-Z0-9]{17}\b/g);
  if (!matches) return undefined;
  for (const candidate of matches) {
    // Must contain both letters and digits and not be a URL hash / pure hex token
    if (/[A-HJ-NPR-Z]/.test(candidate) && /\d/.test(candidate) && !/^[0-9A-F]{17}$/.test(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

const TRUE_SALVAGE_RE =
  /(copart|synetiq|iaai|hills-motors|asm-autos|hbc\.co\.uk|salvage|cat\s?[scdn]\b|category\s?[scdn]\b|write[\s-]?off)/;
const RETAIL_AUCTION_RE =
  /(collectingcars|carandclassic|manorparkclassics|theclassicvaluer|classic\.com|historics|mathewsons|bonhams|rmsothebys|iconicauctioneers|silverstoneauctions|brightwells|hammer\s+price|\bauction\b|lot\s?#?\d+)/;

function inferAdvertStatus(text: string, url: string, isSalvage: boolean): OsintAdvertStatus {
  const combined = `${text} ${url}`.toLowerCase();
  if (isSalvage || TRUE_SALVAGE_RE.test(combined)) {
    return 'Salvage Auction';
  }
  if (RETAIL_AUCTION_RE.test(combined)) {
    return 'Enthusiast / Retail Auction';
  }
  if (
    /(sold\s+for|listing\s+ended|auction\s+ended|previously\s+sold|\bsold\b|archive|no\s+longer\s+available)/.test(
      combined,
    )
  ) {
    return 'Historical / Sold';
  }
  return 'For Sale';
}

function heuristicCategory(candidate: RawOrganicCandidate): OsintCategory {
  const haystack = `${candidate.domain} ${candidate.url} ${candidate.title} ${candidate.snippet}`.toLowerCase();
  if (TRUE_SALVAGE_RE.test(haystack)) {
    return 'Salvage Auction';
  }
  if (RETAIL_AUCTION_RE.test(haystack)) {
    return 'Retail / Enthusiast Auction';
  }
  if (
    candidate.isSalesDomain ||
    /(autotrader|ebay\.co\.uk|gumtree|motors\.co\.uk|facebook\.com\/marketplace|pistonheads\.com\/buy|for sale|£\d)/.test(
      haystack,
    )
  ) {
    return 'For Sale Listing';
  }
  if (
    /(forum|thread|m3cutters|pistonheads|reddit|ownersclub|bimmerpost|audi-sport|build)/.test(
      haystack,
    )
  ) {
    return 'Forum Mention';
  }
  if (/(facebook\.com|instagram|flickr|platesmania|autogespot|spotted|trackday|youtube)/.test(haystack)) {
    return 'Spotted / Social';
  }
  return 'News / Registry';
}

function isLikelyAdvertCandidate(candidate: RawOrganicCandidate): boolean {
  if (candidate.isSalesDomain || candidate.isAuctionOrClassified || candidate.lotNumber) return true;
  const hay = `${candidate.title} ${candidate.snippet}`.toLowerCase();
  if (candidate.extractedPrice && /(for sale|sold|auction|classified|dealer|motors|miles|lot|estimate)/i.test(hay)) {
    return true;
  }
  return /(for sale|sold for|hammer price|salvage lot|cat [scdn]\b|collecting cars|car and classic|guide price|auction lot)/i.test(
    hay,
  );
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Low-memory, zero-concat-thrash Uint8Array -> Base64 encoder safe for Deno Edge Workers.
 */
function uint8ArrayToBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  const out: string[] = [];
  let i = 0;
  for (; i + 2 < len; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out.push(
      BASE64_CHARS.charAt((n >>> 18) & 63) +
        BASE64_CHARS.charAt((n >>> 12) & 63) +
        BASE64_CHARS.charAt((n >>> 6) & 63) +
        BASE64_CHARS.charAt(n & 63),
    );
  }
  if (i < len) {
    const b0 = bytes[i]!;
    const hasB1 = i + 1 < len;
    const b1 = hasB1 ? bytes[i + 1]! : 0;
    const n = (b0 << 16) | (b1 << 8);
    out.push(
      BASE64_CHARS.charAt((n >>> 18) & 63) +
        BASE64_CHARS.charAt((n >>> 12) & 63) +
        (hasB1 ? BASE64_CHARS.charAt((n >>> 6) & 63) : '=') +
        '=',
    );
  }
  return out.join('');
}

/**
 * Streams a Response body up to `maxBytes` and cancels immediately if exceeded,
 * preventing multi-megabyte auction images or HTML pages from OOM-crashing the isolate (HTTP 546).
 */
async function readResponseBytesBounded(
  res: Response,
  maxBytes: number,
  rejectOnExceed: boolean,
): Promise<Uint8Array | null> {
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      if (total + value.byteLength > maxBytes) {
        if (rejectOnExceed) {
          await reader.cancel().catch(() => {});
          return null;
        }
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } catch {
    await reader.cancel().catch(() => {});
    return null;
  }

  if (total === 0) return null;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function normaliseSupportedImageMime(
  contentType: string | null,
  url: string,
): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  const ct = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (ct === 'image/jpeg' || ct === 'image/jpg') return 'image/jpeg';
  if (ct === 'image/png') return 'image/png';
  if (ct === 'image/webp') return 'image/webp';
  if (ct.startsWith('image/svg') || ct === 'image/gif' || ct.includes('icon')) return null;

  if (ct.startsWith('image/')) return 'image/jpeg';
  if (/\.(png)(\?|$)/i.test(url)) return 'image/png';
  if (/\.(webp)(\?|$)/i.test(url)) return 'image/webp';
  if (/\.(jpe?g)(\?|$)/i.test(url)) return 'image/jpeg';
  return null;
}

async function fetchSingleImageAttempt(
  url: string,
): Promise<{ base64: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' } | null> {
  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), IMAGE_FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': DESKTOP_USER_AGENT,
        Accept: 'image/webp,image/png,image/jpeg,image/*;q=0.8',
      },
    });

    if (!res.ok) return null;

    const mimeType = normaliseSupportedImageMime(res.headers.get('content-type'), url);
    if (!mimeType) return null;

    const declaredLength = Number.parseInt(res.headers.get('content-length') ?? '', 10);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
      return null;
    }

    const bytes = await readResponseBytesBounded(res, MAX_IMAGE_BYTES, true);
    if (!bytes || bytes.byteLength === 0) {
      return null;
    }

    return {
      base64: uint8ArrayToBase64(bytes),
      mimeType,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Resilient image downloader with Google `gstatic` thumbnail fallback (`2500ms` per attempt).
 */
async function fetchCandidateImageBase64(
  candidate: RawImageCandidate,
): Promise<DownloadedCandidateImage | null> {
  const fullResult = await fetchSingleImageAttempt(candidate.imageUrl);
  if (fullResult) {
    return {
      id: candidate.id,
      base64: fullResult.base64,
      mimeType: fullResult.mimeType,
      fetchedFrom: 'full',
    };
  }

  if (candidate.thumbnailUrl && candidate.thumbnailUrl !== candidate.imageUrl) {
    const thumbResult = await fetchSingleImageAttempt(candidate.thumbnailUrl);
    if (thumbResult) {
      return {
        id: candidate.id,
        base64: thumbResult.base64,
        mimeType: thumbResult.mimeType,
        fetchedFrom: 'thumbnail',
      };
    }
  }

  return null;
}

async function runSerperWebQuery(
  apiKey: string,
  q: string,
  num: number,
  bucket: OsintWebMention['queryBucket'],
): Promise<
  Array<{
    title: string;
    url: string;
    snippet: string;
    date?: string;
    bucket: OsintWebMention['queryBucket'];
  }>
> {
  const res = await fetch(SERPER_WEB_URL, {
    method: 'POST',
    headers: {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ q, gl: 'gb', hl: 'en', num: Math.min(10, num) }),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { message?: string };
    throw Object.assign(
      new Error(`Serper web search (${bucket}) failed: ${errBody.message ?? `HTTP ${res.status}`}`),
      { statusCode: res.status },
    );
  }

  const data = (await res.json()) as SerperSearchResponse;
  return (data.organic ?? [])
    .filter((item): item is Required<Pick<typeof item, 'title' | 'link'>> & typeof item =>
      Boolean(item.title && item.link),
    )
    .map((item) => ({
      title: item.title.trim(),
      url: item.link.trim(),
      snippet: item.snippet?.trim() ?? '',
      date: item.date?.trim(),
      bucket,
    }));
}

async function runSerperImageQuery(
  apiKey: string,
  q: string,
  num: number,
  priorityBoost: number,
): Promise<Array<Omit<RawImageCandidate, 'id'>>> {
  const res = await fetch(SERPER_IMAGES_URL, {
    method: 'POST',
    headers: {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ q, gl: 'gb', hl: 'en', num: Math.min(10, num) }),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { message?: string };
    throw Object.assign(
      new Error(`Serper image search failed: ${errBody.message ?? `HTTP ${res.status}`}`),
      { statusCode: res.status },
    );
  }

  const data = (await res.json()) as SerperImageResponse;
  return (data.images ?? [])
    .filter((img) => Boolean((img.imageUrl || img.thumbnailUrl) && (img.link || img.imageUrl)))
    .map((img, idx) => {
      const sourceUrl = (img.link || img.imageUrl || '').trim();
      const imageUrl = (img.imageUrl || img.thumbnailUrl || '').trim();
      const thumbnailUrl = (img.thumbnailUrl || img.imageUrl || '').trim();
      const sourceDomain =
        img.domain?.replace(/^www\./, '').toLowerCase() || extractDomain(sourceUrl);
      return {
        title: img.title?.trim() || 'Indexed Vehicle Photograph',
        imageUrl,
        thumbnailUrl,
        sourceUrl,
        sourceDomain,
        width: img.imageWidth,
        height: img.imageHeight,
        priority: priorityBoost + Math.max(0, 10 - idx),
        fromVerifiedVrmPage: false,
      };
    });
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&pound;/g, '£')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function resolveAbsoluteUrl(candidateUrl: string, baseUrl: string): string | null {
  try {
    const clean = decodeHtmlEntities(candidateUrl.trim());
    if (!clean || clean.startsWith('data:') || clean.startsWith('javascript:')) return null;
    const resolved = new URL(clean, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function isCleanPhotoAssetUrl(url: string, tagContext = ''): boolean {
  if (/\.(svg|gif|ico)(\?|$)/i.test(url)) return false;
  if (UI_IMAGE_ASSET_PATTERN.test(`${url} ${tagContext}`)) return false;
  // Discard tiny explicitly sized thumbnail icons (e.g. width="24" or 32x32 in filename)
  const smallDimAttr = tagContext.match(/\b(?:width|height)=["']?(\d{1,3})["']?/i);
  if (smallDimAttr?.[1]) {
    const px = Number.parseInt(smallDimAttr[1], 10);
    if (px > 0 && px < 100) return false;
  }
  return true;
}

/**
 * Picks the largest-resolution URL from an HTML `srcset` / `data-srcset` attribute.
 */
function pickLargestFromSrcset(srcset: string): string | null {
  const entries = srcset
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  let bestUrl: string | null = null;
  let bestScore = -1;

  for (const entry of entries) {
    const tokens = entry.split(/\s+/);
    const url = tokens[0];
    if (!url) continue;
    const descriptor = tokens[1] ?? '';
    let score = 1;
    const widthMatch = descriptor.match(/^(\d+)w$/i);
    const densityMatch = descriptor.match(/^(\d+(?:\.\d+)?)x$/i);
    if (widthMatch?.[1]) {
      score = Number.parseInt(widthMatch[1], 10);
    } else if (densityMatch?.[1]) {
      score = Math.round(Number.parseFloat(densityMatch[1]) * 1000);
    }
    if (score >= bestScore) {
      bestScore = score;
      bestUrl = url;
    }
  }

  return bestUrl;
}

function extractMetaContent(html: string, key: string): string | undefined {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(
      `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
      'i',
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
      'i',
    ),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) return decodeHtmlEntities(m[1].trim());
  }
  return undefined;
}

function extractAttr(tag: string, attrName: string): string | undefined {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]+)"|'([^']+)')`, 'i');
  const m = tag.match(re);
  return m?.[1] ?? m?.[2];
}

/**
 * Deep gallery image extraction from auction / classified / forum HTML:
 * - meta[property="og:image"] and meta[name="twitter:image"]
 * - <source> inside <picture> (srcset / data-srcset / src)
 * - <img> tags (largest URL in srcset / data-srcset, data-src, data-lazy-src, data-original, src)
 * Returns up to MAX_PHOTOS_PER_PAGE (4) clean, resolved absolute image URLs.
 */
function extractDeepGalleryImages(html: string, baseUrl: string): string[] {
  const collected = new Map<string, string>(); // dedupKey -> resolvedUrl

  const addCandidate = (rawUrl?: string | null, tagContext = '') => {
    if (!rawUrl || collected.size >= MAX_PHOTOS_PER_PAGE) return;
    const resolved = resolveAbsoluteUrl(rawUrl, baseUrl);
    if (!resolved) return;
    if (!isCleanPhotoAssetUrl(resolved, tagContext)) return;
    const dedupKey = normaliseUrlForDedup(resolved);
    if (!collected.has(dedupKey)) {
      collected.set(dedupKey, resolved);
    }
  };

  // 1. OpenGraph & Twitter cards (usually the hero vehicle photo)
  addCandidate(extractMetaContent(html, 'og:image'));
  addCandidate(extractMetaContent(html, 'og:image:secure_url'));
  addCandidate(extractMetaContent(html, 'twitter:image'));

  // 2. <picture> -> <source> elements (modern auction/WordPress/Next.js responsive galleries)
  const pictureRegex = /<picture\b[^>]*>([\s\S]*?)<\/picture>/gi;
  let picMatch: RegExpExecArray | null = pictureRegex.exec(html);
  while (picMatch !== null && collected.size < MAX_PHOTOS_PER_PAGE) {
    const inner = picMatch[1] ?? '';
    const sourceRegex = /<source\b[^>]*>/gi;
    let srcMatch: RegExpExecArray | null = sourceRegex.exec(inner);
    while (srcMatch !== null && collected.size < MAX_PHOTOS_PER_PAGE) {
      const tag = srcMatch[0] ?? '';
      const srcset = extractAttr(tag, 'data-srcset') ?? extractAttr(tag, 'srcset');
      const best = srcset ? pickLargestFromSrcset(srcset) : extractAttr(tag, 'src');
      addCandidate(best, tag);
      srcMatch = sourceRegex.exec(inner);
    }
    picMatch = pictureRegex.exec(html);
  }

  // 3. <img> tags (prefer high-res lazy/srcset attributes before fallback src)
  const imgRegex = /<img\b[^>]*>/gi;
  let imgMatch: RegExpExecArray | null = imgRegex.exec(html);
  while (imgMatch !== null && collected.size < MAX_PHOTOS_PER_PAGE) {
    const tag = imgMatch[0] ?? '';
    const srcset = extractAttr(tag, 'data-srcset') ?? extractAttr(tag, 'srcset');
    const largestSrcset = srcset ? pickLargestFromSrcset(srcset) : null;
    const lazySrc =
      extractAttr(tag, 'data-original') ??
      extractAttr(tag, 'data-lazy-src') ??
      extractAttr(tag, 'data-src');
    const plainSrc = extractAttr(tag, 'src');

    addCandidate(largestSrcset ?? lazySrc ?? plainSrc, tag);
    imgMatch = imgRegex.exec(html);
  }

  return Array.from(collected.values());
}

/**
 * Crawls a non-blocked discovered page (3500ms timeout) to extract gallery photos,
 * og:image, price metadata, and lot details, silently falling back on any error.
 */
async function crawlDiscoveredPage(candidate: RawOrganicCandidate): Promise<void> {
  if (
    ANTI_BOT_NO_SCRAPE_DOMAINS.test(candidate.domain) ||
    ANTI_BOT_NO_SCRAPE_DOMAINS.test(candidate.url)
  ) {
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SCRAPE_TIMEOUT_MS);

  try {
    const res = await fetch(candidate.url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': DESKTOP_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-GB,en;q=0.9',
      },
    });

    if (!res.ok) return;
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html')) return;

    const htmlBytes = await readResponseBytesBounded(res, MAX_HTML_BYTES, false);
    if (!htmlBytes) return;
    const html = new TextDecoder('utf-8', { fatal: false }).decode(htmlBytes);

    candidate.scrapedImages = extractDeepGalleryImages(html, candidate.url);

    if (!candidate.extractedPrice) {
      const metaPrice =
        extractMetaContent(html, 'product:price:amount') ??
        extractMetaContent(html, 'og:price:amount');
      if (metaPrice && /^\d+(?:[.,]\d+)?$/.test(metaPrice.replace(/,/g, ''))) {
        const numeric = Math.round(Number.parseFloat(metaPrice.replace(/,/g, '')));
        if (numeric >= 250 && numeric <= 5_000_000) {
          candidate.extractedPrice = `£${numeric.toLocaleString('en-GB')}`;
        }
      } else {
        const jsonLdPrice = html.match(/"price"\s*:\s*"?(\d{3,7})(?:\.\d{2})?"?/i);
        if (jsonLdPrice?.[1]) {
          const numeric = Number.parseInt(jsonLdPrice[1], 10);
          if (numeric >= 250 && numeric <= 5_000_000) {
            candidate.extractedPrice = `£${numeric.toLocaleString('en-GB')}`;
          }
        }
      }
    }
  } catch {
    // Silent fallback to Serper snippet & thumbnail
  } finally {
    clearTimeout(timeout);
  }
}

function bindSerperImagesToOrganic(
  organics: RawOrganicCandidate[],
  images: RawImageCandidate[],
): void {
  const imageBySourceUrl = new Map<string, RawImageCandidate>();
  for (const img of images) {
    const key = normaliseUrlForDedup(img.sourceUrl);
    if (!imageBySourceUrl.has(key)) {
      imageBySourceUrl.set(key, img);
    }
  }

  for (const org of organics) {
    const exactKey = normaliseUrlForDedup(org.url);
    const exactImg = imageBySourceUrl.get(exactKey);
    if (exactImg) {
      org.matchedImgId = exactImg.id;
      continue;
    }

    const orgIdTokens = org.url.match(/\d{4,}/g) ?? [];
    const orgWords = new Set(
      org.title
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4),
    );

    let bestImg: RawImageCandidate | undefined;
    let bestScore = 0;

    for (const img of images) {
      if (img.sourceDomain !== org.domain) continue;
      let score = 1;
      for (const idTok of orgIdTokens) {
        if (img.sourceUrl.includes(idTok) || img.imageUrl.includes(idTok)) {
          score += 5;
        }
      }
      const imgWords = img.title.toLowerCase().split(/[^a-z0-9]+/);
      for (const w of imgWords) {
        if (orgWords.has(w)) score += 1;
      }
      if (score > bestScore && score >= 2) {
        bestScore = score;
        bestImg = img;
      }
    }

    if (bestImg) {
      org.matchedImgId = bestImg.id;
    }
  }
}

/**
 * Dual-Tier Gemini Vision Plate OCR & Vehicle Verification (batches of up to 8 images).
 * Keeps exact_plate_match, partial_plate_match, and vehicle_visual_match (including
 * photos scraped directly from VRM-verified auction lot pages whose plates are angled/small).
 */
async function runGeminiVisionOcrBatch(
  apiKey: string,
  formattedVrm: string,
  normalisedVrm: string,
  vehicleContext: VehicleOsintRequest['vehicleContext'],
  batch: DownloadedCandidateImage[],
  candidateMap: Map<string, RawImageCandidate>,
): Promise<GeminiVisionItem[]> {
  if (batch.length === 0) return [];

  const targetVehicleDesc =
    [
      vehicleContext?.colour,
      vehicleContext?.yearOfManufacture ? String(vehicleContext.yearOfManufacture) : null,
      vehicleContext?.make,
      vehicleContext?.model,
    ]
      .filter(Boolean)
      .join(' ') || 'Unknown UK vehicle';

  const instruction = `You are an expert UK ANPR (number plate OCR) and automotive visual verification analyst.
Target UK Vehicle Registration: "${formattedVrm}" (compact: "${normalisedVrm}")
Target Vehicle Description: ${targetVehicleDesc}

Inspect EVERY numbered image below (img_1, img_2, ...) carefully and return one JSON object per image ID:
- id: exact image ID ("img_X")
- detectedPlates: array of ALL legible UK number plates read directly from vehicles in the photo (uppercase, NO spaces, e.g. ["R471VJB"]). Return [] if no plate characters are legible.
- matchType:
  * "exact_plate_match": a visible plate on a vehicle matches "${normalisedVrm}" (accounting for standard UK OCR character lookalikes 0/O, 1/I, 8/B, 5/S, 2/Z ONLY when the rest of the plate matches).
  * "partial_plate_match": a plate is partially obscured, angled, or low-resolution, but the legible characters align with "${normalisedVrm}".
  * "vehicle_visual_match": plate is too small, angled, rear/interior/engine-bay shot, or unreadable — OR the photo was scraped directly from a VRM-verified auction/classified page (marked VRM-verified page = true) — AND the vehicle's colour, make, and model genuinely match "${targetVehicleDesc}" (or clearly shows its interior/engine/details from that auction lot). Do NOT use this if a completely different UK registration plate is clearly readable, or if it's a site logo, placeholder, stock graphic, or wrong car.
  * "no_match": site logo, placeholder graphic, unrelated product, wrong make/model/colour car, or a clearly different UK registration plate.
- confidence: float from 0.0 to 1.0
- visualSummary: concise 1-sentence description of what is visible in the photo (e.g. "Silver BMW Z3 M Roadster on auction studio floor; front plate R471 VJB clearly legible").

Return results for EVERY image ID provided.`;

  const parts: Array<
    | { text: string }
    | { inlineData: { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string } }
  > = [{ text: instruction }];

  for (const item of batch) {
    const meta = candidateMap.get(item.id);
    parts.push({
      text: `Image ID: ${item.id} | Source domain: ${meta?.sourceDomain ?? 'unknown'} | VRM-verified page: ${meta?.fromVerifiedVrmPage ? 'true' : 'false'} | Caption: ${meta?.title ?? 'Untitled'} | Fetched from: ${item.fetchedFrom}`,
    });
    parts.push({
      inlineData: {
        mimeType: item.mimeType,
        data: item.base64,
      },
    });
  }

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      results: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            id: { type: 'STRING' },
            detectedPlates: {
              type: 'ARRAY',
              items: { type: 'STRING' },
            },
            matchType: {
              type: 'STRING',
              enum: [
                'exact_plate_match',
                'partial_plate_match',
                'vehicle_visual_match',
                'no_match',
              ],
            },
            confidence: { type: 'NUMBER' },
            visualSummary: { type: 'STRING' },
          },
          required: ['id', 'detectedPlates', 'matchType', 'confidence', 'visualSummary'],
        },
      },
    },
    required: ['results'],
  };

  const geminiModel = Deno.env.get('GEMINI_MODEL')?.trim() || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema,
      },
    }),
  });

  if (!res.ok) return [];

  const payload = (await res.json().catch(() => ({}))) as GeminiGenerateContentResponse;
  const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) return [];

  const parsed = JSON.parse(rawText) as GeminiVisionBatchResponse;
  return Array.isArray(parsed.results) ? parsed.results : [];
}

async function runAllVisionOcrBatches(
  formattedVrm: string,
  normalisedVrm: string,
  vehicleContext: VehicleOsintRequest['vehicleContext'],
  candidates: RawImageCandidate[],
): Promise<Map<string, { item: GeminiVisionItem; fetchedFrom: 'full' | 'thumbnail' }>> {
  const apiKey = Deno.env.get('GEMINI_API_KEY');
  const resultsMap = new Map<
    string,
    { item: GeminiVisionItem; fetchedFrom: 'full' | 'thumbnail' }
  >();
  if (!apiKey || candidates.length === 0) return resultsMap;

  const candidateMap = new Map(candidates.map((c) => [c.id, c]));

  // Process candidates in small sequential chunks (6 at a time) so base64 buffers
  // from chunk 1 are eligible for GC before chunk 2 is downloaded — avoids HTTP 546 OOM.
  for (let i = 0; i < candidates.length; i += VISION_BATCH_SIZE) {
    const slice = candidates.slice(i, i + VISION_BATCH_SIZE);
    const downloadSettled = await Promise.allSettled(
      slice.map((cand) => fetchCandidateImageBase64(cand)),
    );

    const batch: DownloadedCandidateImage[] = [];
    const fetchedFromById = new Map<string, 'full' | 'thumbnail'>();

    for (const outcome of downloadSettled) {
      if (outcome.status === 'fulfilled' && outcome.value) {
        batch.push(outcome.value);
        fetchedFromById.set(outcome.value.id, outcome.value.fetchedFrom);
      }
    }

    if (batch.length === 0) continue;

    try {
      const visionItems = await runGeminiVisionOcrBatch(
        apiKey,
        formattedVrm,
        normalisedVrm,
        vehicleContext,
        batch,
        candidateMap,
      );
      for (const visionItem of visionItems) {
        if (!candidateMap.has(visionItem.id)) continue;
        resultsMap.set(visionItem.id, {
          item: visionItem,
          fetchedFrom: fetchedFromById.get(visionItem.id) ?? 'thumbnail',
        });
      }
    } catch {
      // Non-blocking: continue with remaining batches
    }
  }

  return resultsMap;
}

async function synthesiseOrganicWithGemini(
  formattedVrm: string,
  normalisedVrm: string,
  discoveredVin: string | undefined,
  vehicleContext: VehicleOsintRequest['vehicleContext'],
  organics: RawOrganicCandidate[],
  visionHighlights: Array<{ id: string; status: PhotoOcrStatus; summary?: string }>,
): Promise<GeminiStructuredOrganic | null> {
  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey || (organics.length === 0 && visionHighlights.length === 0)) return null;

  const contextSummary = [
    vehicleContext?.yearOfManufacture ? `Year: ${vehicleContext.yearOfManufacture}` : null,
    vehicleContext?.make ? `Make: ${vehicleContext.make}` : null,
    vehicleContext?.model ? `Model: ${vehicleContext.model}` : null,
    vehicleContext?.colour ? `Colour: ${vehicleContext.colour}` : null,
    discoveredVin ? `VIN: ${discoveredVin}` : null,
  ]
    .filter(Boolean)
    .join(', ');

  const prompt = `You are a strict UK vehicle OSINT & car-sales analyst reviewing search results for registration "${formattedVrm}" (compact: "${normalisedVrm}").
Known official DVLA/DVSA vehicle details: ${contextSummary || 'Not supplied'}.

CRITICAL RULES:
- Reference items ONLY by their exact deterministic IDs ("org_1", "img_1", etc.). NEVER invent IDs.
- NEVER collapse or deduplicate distinct auction lots on the same website! If the same auction house (e.g. Manor Park Classics) has 3 or 4 separate orgIds for different auction dates or lot numbers (e.g. lot=1049 vs lot=2816), keep EVERY SINGLE ONE as its own advert entry with its own orgId, lotNumber, price/estimate, and date.
- Do NOT require the VRM to appear inside the URL string — Auto Trader, Facebook Marketplace, Car & Classic, eBay, and forum URLs use numeric listing IDs while the VRM is in the title/snippet.
- DISCARD false positives: generic UK reg-lookup aggregator sites (carcheck, totalcarcheck, fuzzyreg, motorscan, carvertical), partial-plate prefixes, power tools/products, or vehicles clearly contradicting the known make/model/year/colour.
- KEEP Facebook /videos/ or /watch/ hits when the snippet genuinely mentions the VRM or matching vehicle.

Task:
1. Classify verified UK car sales listings, classifieds, and auction/salvage lots into "adverts" (orgId, optional imgId, platform, optional lotNumber, optional price, optional mileage, status, relevanceScore).
2. Classify verified non-advert web sightings (reviews like What Car?, forums, owner clubs, car-meet posts, Facebook video/feed sightings, spotting galleries, news) into "sightings" (orgId, optional imgId, category, relevanceScore). Do not duplicate orgIds already used in adverts.
3. Write a concise 1–2 sentence "executiveSummary" of what the web, auction history, and verified photos reveal about this specific vehicle.

Organic Results JSON:
${JSON.stringify(
  organics.map((o) => ({
    orgId: o.id,
    domain: o.domain,
    platform: o.platform,
    url: o.url,
    title: o.title,
    snippet: o.snippet,
    date: o.publishedDate ?? null,
    lotNumber: o.lotNumber ?? null,
    extractedPrice: o.extractedPrice ?? null,
    extractedMileage: o.extractedMileage ?? null,
    matchedByVin: o.matchedByVin,
    matchedImgId: o.matchedImgId ?? null,
    sourceNote: o.sourceNote ?? null,
  })),
)}

Verified Photo Vision OCR Highlights JSON:
${JSON.stringify(visionHighlights)}`;

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      executiveSummary: { type: 'STRING' },
      adverts: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            orgId: { type: 'STRING' },
            imgId: { type: 'STRING' },
            platform: { type: 'STRING' },
            lotNumber: { type: 'STRING' },
            price: { type: 'STRING' },
            mileage: { type: 'STRING' },
            status: {
              type: 'STRING',
              enum: [
                'For Sale',
                'Historical / Sold',
                'Enthusiast / Retail Auction',
                'Salvage Auction',
              ],
            },
            relevanceScore: { type: 'NUMBER' },
          },
          required: ['orgId', 'platform', 'status', 'relevanceScore'],
        },
      },
      sightings: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            orgId: { type: 'STRING' },
            imgId: { type: 'STRING' },
            category: {
              type: 'STRING',
              enum: [
                'Forum Mention',
                'Salvage Auction',
                'Retail / Enthusiast Auction',
                'For Sale Listing',
                'Spotted / Social',
                'News / Registry',
              ],
            },
            relevanceScore: { type: 'NUMBER' },
          },
          required: ['orgId', 'category', 'relevanceScore'],
        },
      },
    },
    required: ['executiveSummary', 'adverts', 'sightings'],
  };

  const geminiModel = Deno.env.get('GEMINI_MODEL')?.trim() || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema,
      },
    }),
  });

  if (!res.ok) return null;

  const payload = (await res.json().catch(() => ({}))) as GeminiGenerateContentResponse;
  const text = payload.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) return null;

  return JSON.parse(text) as GeminiStructuredOrganic;
}

const OSINT_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

interface CachedOsintPayload {
  discoveredVin?: string;
  executiveSummary: string;
  top_3_checks: string[];
  adverts: OsintAdvert[];
  sightings: OsintSighting[];
  mentions: OsintWebMention[];
  photos: OsintPhotoResult[];
  rawCounts: VehicleOsintResult['rawCounts'];
  errors: SourceError[];
  fetchedAt: string;
}

async function readOsintCache(
  vrm: string,
  expectedMake?: string,
  expectedYear?: number,
): Promise<CachedOsintPayload | null> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return null;
  try {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/vehicle_osint_cache?select=make,year_of_manufacture,payload,checked_at&vrm=eq.${encodeURIComponent(vrm)}&limit=1`,
      {
        headers: {
          apikey: cfg.serviceKey,
          Authorization: `Bearer ${cfg.serviceKey}`,
        },
      },
    );
    if (!res.ok) return null;
    const rows = (await res.json().catch(() => [])) as Array<{
      make?: string | null;
      year_of_manufacture?: number | null;
      payload?: CachedOsintPayload;
      checked_at?: string;
    }>;
    const row = rows[0];
    if (!row?.payload || !row.checked_at) return null;
    if (Date.now() - Date.parse(row.checked_at) > OSINT_CACHE_TTL_MS) return null;
    // Guard against cherished plate transfers if vehicle identity disagrees
    if (
      expectedMake &&
      row.make &&
      expectedMake.trim().toUpperCase() !== row.make.trim().toUpperCase()
    ) {
      return null;
    }
    if (
      typeof expectedYear === 'number' &&
      typeof row.year_of_manufacture === 'number' &&
      expectedYear !== row.year_of_manufacture
    ) {
      return null;
    }
    return row.payload;
  } catch {
    return null;
  }
}

async function writeOsintCache(
  vrm: string,
  payload: CachedOsintPayload,
  make?: string,
  year?: number,
): Promise<void> {
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return;
  try {
    await fetch(`${cfg.supabaseUrl}/rest/v1/vehicle_osint_cache?on_conflict=vrm`, {
      method: 'POST',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({
        vrm,
        make: make?.trim().toUpperCase() || null,
        year_of_manufacture: typeof year === 'number' ? year : null,
        payload,
        checked_at: new Date().toISOString(),
      }),
    });
  } catch {
    // Non-blocking cache write
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const startedAt = Date.now();
  let body: VehicleOsintRequest;
  try {
    body = (await req.json()) as VehicleOsintRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400);
  }

  const normalised = normaliseVrm(body.vrm ?? '');
  if (!isValidUkVrm(normalised)) {
    return errorResponse('Invalid UK vehicle registration mark.', 400);
  }

  // Allow verified internal B2B trade-report calls (dealer credit already reserved)
  // without deducting consumer buyer_pass credits; otherwise enforce user auth + paywall.
  const internalTrade = await verifyInternalTradeReportCall(req, normalised);
  let effectiveUserId: string;
  let paidAccess: { allowed: boolean; requiresCreditCommit: boolean; reason?: string };

  if (internalTrade.ok) {
    effectiveUserId = internalTrade.userId;
    paidAccess = { allowed: true, requiresCreditCommit: false };
  } else {
    const auth = await requireAuthenticatedUser(req);
    if (!auth.ok) {
      return errorResponse(auth.message, auth.status);
    }
    effectiveUserId = auth.user.id;

    // Strict server-side paywall gate BEFORE firing any Serper or Gemini Vision calls
    // so free users never consume paid OSINT or multimodal AI credits.
    paidAccess = await checkVehiclePaidAccess(auth.user, normalised);
    if (!paidAccess.allowed) {
      return errorResponse(
        paidAccess.reason ||
          'Unlock a full vehicle report to run Deep Web OSINT, past adverts, and photo OCR checks.',
        403,
      );
    }

    const withinLimit = await checkUserRateLimit(effectiveUserId, 'vehicle-osint', 20);
    if (!withinLimit) {
      return errorResponse('Hourly Deep Web OSINT rate limit exceeded. Please try again later.', 429);
    }
  }

  const formatted = formatUkVrm(normalised);
  const make = body.vehicleContext?.make?.trim();

  // Check 24-hour OSINT cache first to avoid duplicate Serper + Gemini Vision spend
  const cachedOsint = await readOsintCache(
    normalised,
    make,
    body.vehicleContext?.yearOfManufacture,
  );
  if (cachedOsint) {
    let premiumFullGuide: PremiumFullBuyingGuide | null = null;
    let guideCached = false;
    const cachedTop3 = Array.isArray(cachedOsint.top_3_checks) ? cachedOsint.top_3_checks : [];

    if (body.includeFullGuide === true) {
      const fullResult = await getOrGeneratePremiumFullGuide(
        {
          registration: formatted,
          normalisedRegistration: normalised,
          vehicleContext: body.vehicleContext,
          osintSummary: cachedOsint.executiveSummary,
        },
        cachedTop3,
      );
      premiumFullGuide = fullResult.guide;
      guideCached = fullResult.cached;
      if (premiumFullGuide && paidAccess.requiresCreditCommit) {
        await commitVehicleCreditUnlock(effectiveUserId, normalised, {
          vin: cachedOsint.discoveredVin,
          make: body.vehicleContext?.make,
          year: body.vehicleContext?.yearOfManufacture,
        });
      }
    }

    await logApiUsage({
      userId: effectiveUserId,
      functionName: 'vehicle-osint',
      provider: 'serper_gemini_cache',
      vrm: normalised,
      statusCode: 200,
      latencyMs: Date.now() - startedAt,
      estCostPence: 0,
    });

    return jsonResponse({
      vrm: formatted,
      normalisedVrm: normalised,
      discoveredVin: cachedOsint.discoveredVin,
      executiveSummary: cachedOsint.executiveSummary,
      top_3_checks: cachedTop3,
      premium_full_guide: premiumFullGuide,
      ...(premiumFullGuide ? { guide_cached: guideCached } : {}),
      adverts: cachedOsint.adverts,
      sightings: cachedOsint.sightings,
      mentions: cachedOsint.mentions,
      photos: cachedOsint.photos,
      rawCounts: cachedOsint.rawCounts,
      errors: cachedOsint.errors,
      fetchedAt: cachedOsint.fetchedAt,
    } satisfies VehicleOsintResult);
  }

  const serperApiKey = Deno.env.get('SERPER_API_KEY');
  if (!serperApiKey) {
    return errorResponse('Server misconfiguration: SERPER_API_KEY is not set.', 500);
  }

  const hasSeparateSpaced = formatted !== normalised;
  const vrmExpr = hasSeparateSpaced ? `("${formatted}" OR "${normalised}")` : `"${normalised}"`;

  // 1. Separate Unspaced & Spaced Serper Queries (Search + Images)
  const searchUnspaced = `"${normalised}"`;
  const searchSpaced = hasSeparateSpaced ? `"${formatted}"` : null;
  const searchSalesSites = `${vrmExpr} (site:autotrader.co.uk OR site:facebook.com/marketplace OR site:carandclassic.com OR site:pistonheads.com OR site:collectingcars.com OR site:theclassicvaluer.com OR site:classic.com OR site:ebay.co.uk OR site:gumtree.com)`;
  const searchMakeBoost = make ? `"${formatted}" ${make}` : null;

  const imgUnspaced = `"${normalised}"`;
  const imgSpaced = hasSeparateSpaced ? `"${formatted}"` : null;
  const imgSocial = `${vrmExpr} (site:facebook.com OR site:instagram.com)`;

  const errors: SourceError[] = [];

  const searchTasks = [
    runSerperWebQuery(serperApiKey, searchUnspaced, 10, 'exact_web'),
    searchSpaced
      ? runSerperWebQuery(serperApiKey, searchSpaced, 10, 'exact_web')
      : Promise.resolve([]),
    runSerperWebQuery(serperApiKey, searchSalesSites, 10, 'sales_adverts'),
    searchMakeBoost
      ? runSerperWebQuery(serperApiKey, searchMakeBoost, 10, 'uk_forums')
      : Promise.resolve([]),
  ];

  const imageTasks = [
    runSerperImageQuery(serperApiKey, imgUnspaced, 10, 30),
    imgSpaced
      ? runSerperImageQuery(serperApiKey, imgSpaced, 10, 30)
      : Promise.resolve([]),
    runSerperImageQuery(serperApiKey, imgSocial, 10, 25),
  ];

  const [searchSettled, imageSettled] = await Promise.all([
    Promise.allSettled(searchTasks),
    Promise.allSettled(imageTasks),
  ]);

  // 2. Deduplicate organic results by FULL URL (preserving functional query params like ?lot=1049)
  const organicByUrl = new Map<string, RawOrganicCandidate>();
  let orgCounter = 0;

  const ingestOrganicItem = (
    item: {
      title: string;
      url: string;
      snippet: string;
      date?: string;
      bucket: OsintWebMention['queryBucket'];
    },
    matchedByVin: boolean,
  ) => {
    const domain = extractDomain(item.url);
    if (
      COMPETITOR_REG_LOOKUP_DOMAINS.test(domain) ||
      COMPETITOR_REG_LOOKUP_DOMAINS.test(item.url) ||
      GENERIC_NOISE_DOMAINS.test(domain)
    ) {
      return;
    }

    const combinedText = `${item.title} ${item.snippet} ${item.url}`;
    const hasVrm = containsExactFullVrm(combinedText, normalised, formatted);
    const hasContext = matchesMakeOrModel(combinedText, body.vehicleContext);

    if (!matchedByVin && !hasVrm && !hasContext) {
      return;
    }

    const urlKey = normaliseUrlForDedup(item.url);
    if (organicByUrl.has(urlKey)) return;

    const { platform, isSalesDomain, isSalvage, isAuctionOrClassified } = detectPlatform(
      item.url,
      domain,
      `${item.title} ${item.snippet}`,
    );

    orgCounter += 1;
    organicByUrl.set(urlKey, {
      id: `org_${orgCounter}`,
      title: item.title,
      url: item.url,
      domain,
      platform,
      snippet: item.snippet,
      publishedDate: item.date,
      queryBucket: item.bucket,
      lotNumber: extractLotNumber(`${item.title} ${item.snippet}`, item.url),
      extractedPrice: extractPriceFromText(`${item.title} ${item.snippet}`),
      extractedMileage: extractMileageFromText(`${item.title} ${item.snippet}`),
      inferredStatus: inferAdvertStatus(`${item.title} ${item.snippet}`, item.url, isSalvage),
      isSalesDomain,
      isAuctionOrClassified,
      matchedByVin,
      sourceNote: detectSourceNote(item.url, domain),
      scrapedImages: [],
    });
  };

  for (const outcome of searchSettled) {
    if (outcome.status === 'rejected') {
      const err = outcome.reason as Error & { statusCode?: number };
      errors.push({
        source: 'osint',
        message: err?.message ?? 'Serper web query failed',
        statusCode: err?.statusCode,
      });
      continue;
    }
    for (const item of outcome.value) {
      ingestOrganicItem(item, false);
    }
  }

  // Bonus VIN Chaining: if any top VRM-matched snippet contains a 17-char VIN, run follow-up Serper query
  let discoveredVin: string | undefined;
  for (const org of organicByUrl.values()) {
    const vin = extractVinFromText(`${org.title} ${org.snippet}`);
    if (vin) {
      discoveredVin = vin;
      break;
    }
  }

  if (discoveredVin) {
    try {
      const vinHits = await runSerperWebQuery(
        serperApiKey,
        `"${discoveredVin}"`,
        10,
        'auctions_salvage',
      );
      for (const hit of vinHits) {
        ingestOrganicItem(hit, true);
      }
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      errors.push({
        source: 'osint',
        message: e?.message ?? 'VIN archive follow-up search failed',
        statusCode: e?.statusCode,
      });
    }
  }

  const rawOrganics = Array.from(organicByUrl.values());

  // 3. Deep Gallery Image Extraction from Top 6 Non-Blocked Organic Pages (3500ms timeout)
  const crawlCandidates = [...rawOrganics]
    .filter(
      (org) =>
        !ANTI_BOT_NO_SCRAPE_DOMAINS.test(org.domain) &&
        !ANTI_BOT_NO_SCRAPE_DOMAINS.test(org.url),
    )
    .sort((a, b) => {
      const score = (o: RawOrganicCandidate) =>
        (o.isAuctionOrClassified ? 4 : 0) +
        (o.isSalesDomain ? 3 : 0) +
        (o.lotNumber ? 2 : 0) +
        (o.extractedPrice ? 1 : 0);
      return score(b) - score(a);
    })
    .slice(0, MAX_CRAWLED_PAGES);

  if (crawlCandidates.length > 0) {
    await Promise.allSettled(crawlCandidates.map((page) => crawlDiscoveredPage(page)));
  }

  // 4. Merge Serper /images + Deep-Extracted Page Gallery Images into Vision Queue (max 24)
  const rawImagePool = new Map<string, Omit<RawImageCandidate, 'id'>>();

  const upsertImageCandidate = (cand: Omit<RawImageCandidate, 'id'>) => {
    if (
      !cand.imageUrl ||
      !isCleanPhotoAssetUrl(cand.imageUrl) ||
      GENERIC_NOISE_DOMAINS.test(cand.sourceDomain) ||
      COMPETITOR_REG_LOOKUP_DOMAINS.test(cand.sourceDomain) ||
      COMPETITOR_REG_LOOKUP_DOMAINS.test(cand.sourceUrl)
    ) {
      return;
    }

    const key = normaliseUrlForDedup(cand.imageUrl);
    const existing = rawImagePool.get(key);
    if (!existing) {
      rawImagePool.set(key, cand);
    } else if (cand.priority > existing.priority) {
      rawImagePool.set(key, {
        ...existing,
        ...cand,
        thumbnailUrl: cand.thumbnailUrl || existing.thumbnailUrl,
        fromVerifiedVrmPage: existing.fromVerifiedVrmPage || cand.fromVerifiedVrmPage,
      });
    }
  };

  // Ingest unrestricted Serper /images (captures What Car?, blogs, classifieds, and social photos)
  for (const outcome of imageSettled) {
    if (outcome.status === 'rejected') {
      const err = outcome.reason as Error & { statusCode?: number };
      errors.push({
        source: 'osint',
        message: err?.message ?? 'Serper image query failed',
        statusCode: err?.statusCode,
      });
      continue;
    }

    for (const img of outcome.value) {
      const meta = `${img.title} ${img.sourceUrl} ${img.imageUrl}`;
      const vrmBoost = containsExactFullVrm(meta, normalised, formatted) ? 45 : 0;
      const makeBoost = matchesMakeOrModel(meta, body.vehicleContext) ? 20 : 0;
      const autoPressBoost =
        /(whatcar\.com|autocar\.co\.uk|evo\.co\.uk|topgear\.com|pistonheads\.com|carandclassic\.com|collectingcars\.com|manorparkclassics\.com|theclassicvaluer\.com|classic\.com|autotrader\.co\.uk|copart\.co\.uk|ebay\.co\.uk|facebook\.com|instagram\.com|platesmania\.com|flickr\.com)/i.test(
          img.sourceDomain,
        )
          ? 18
          : 0;

      upsertImageCandidate({
        ...img,
        priority: img.priority + vrmBoost + makeBoost + autoPressBoost,
      });
    }
  }

  // Ingest up to 4 deep gallery images per crawled auction / classified / review page
  for (const org of crawlCandidates) {
    org.scrapedImages.slice(0, MAX_PHOTOS_PER_PAGE).forEach((imgUrl, idx) => {
      upsertImageCandidate({
        title: org.title,
        imageUrl: imgUrl,
        thumbnailUrl: imgUrl,
        sourceUrl: org.url,
        sourceDomain: org.domain,
        priority: 72 - idx * 3,
        fromVerifiedVrmPage: true,
      });
    });
  }

  const candidateImages: RawImageCandidate[] = Array.from(rawImagePool.values())
    .sort((a, b) => b.priority - a.priority)
    .slice(0, MAX_CANDIDATE_IMAGES)
    .map((cand, index) => ({
      ...cand,
      id: `img_${index + 1}`,
    }));

  // Bind candidate images to organic lots deterministically
  bindSerperImagesToOrganic(rawOrganics, candidateImages);

  // 5. Dual-Tier Gemini Vision Plate OCR & Visual Vehicle Verification
  const visionResultsById = await runAllVisionOcrBatches(
    formatted,
    normalised,
    body.vehicleContext,
    candidateImages,
  );

  const verifiedPhotos: OsintPhotoResult[] = [];
  const verifiedPhotoById = new Map<string, OsintPhotoResult>();

  for (const cand of candidateImages) {
    const visionRecord = visionResultsById.get(cand.id);

    if (visionRecord) {
      const { item, fetchedFrom } = visionRecord;
      const detectedPlates = Array.from(
        new Set(
          (item.detectedPlates ?? [])
            .map((p) => normaliseVrm(p))
            .filter((p) => p.length >= 2),
        ),
      );

      const hasExactViaCode = detectedPlates.some((p) =>
        isExactOrLookalikePlateMatch(p, normalised),
      );
      const hasPartialViaCode = detectedPlates.some((p) =>
        isPartialPlateMatch(p, normalised),
      );
      const conflictingOtherPlate = hasConflictingPlate(detectedPlates, normalised);

      let resolvedStatus: PhotoOcrStatus | 'no_match' = VALID_VISION_MATCH_TYPES.has(item.matchType)
        ? item.matchType
        : 'no_match';

      if (hasExactViaCode) {
        resolvedStatus = 'exact_plate_match';
      } else if (conflictingOtherPlate) {
        resolvedStatus = 'no_match';
      } else if (hasPartialViaCode && resolvedStatus === 'no_match') {
        resolvedStatus = 'partial_plate_match';
      }

      if (resolvedStatus === 'no_match') {
        continue;
      }

      const confidence =
        typeof item.confidence === 'number' && Number.isFinite(item.confidence)
          ? Math.max(0, Math.min(1, Number(item.confidence.toFixed(2))))
          : resolvedStatus === 'exact_plate_match'
            ? 0.92
            : 0.72;

      const photo: OsintPhotoResult = {
        id: cand.id,
        title: cand.title,
        imageUrl: cand.imageUrl,
        thumbnailUrl: cand.thumbnailUrl,
        sourceUrl: cand.sourceUrl,
        sourceDomain: cand.sourceDomain,
        domain: cand.sourceDomain,
        ocrStatus: resolvedStatus,
        detectedPlates,
        confidence,
        visualSummary: item.visualSummary?.trim() || undefined,
        fetchedFrom,
        width: cand.width,
        height: cand.height,
      };

      verifiedPhotos.push(photo);
      verifiedPhotoById.set(photo.id, photo);
    } else if (!Deno.env.get('GEMINI_API_KEY')) {
      if (
        cand.fromVerifiedVrmPage ||
        containsExactFullVrm(`${cand.title} ${cand.sourceUrl} ${cand.imageUrl}`, normalised, formatted)
      ) {
        const fallbackPhoto: OsintPhotoResult = {
          id: cand.id,
          title: cand.title,
          imageUrl: cand.imageUrl,
          thumbnailUrl: cand.thumbnailUrl,
          sourceUrl: cand.sourceUrl,
          sourceDomain: cand.sourceDomain,
          domain: cand.sourceDomain,
          ocrStatus: 'unverified',
          detectedPlates: [],
          confidence: 0.5,
          width: cand.width,
          height: cand.height,
        };
        verifiedPhotos.push(fallbackPhoto);
        verifiedPhotoById.set(fallbackPhoto.id, fallbackPhoto);
      }
    }
  }

  // Sort exact_plate_match -> partial_plate_match -> vehicle_visual_match -> unverified
  verifiedPhotos.sort((a, b) => {
    const rankDiff = OCR_SORT_RANK[a.ocrStatus] - OCR_SORT_RANK[b.ocrStatus];
    if (rankDiff !== 0) return rankDiff;
    return b.confidence - a.confidence;
  });

  // 6. Classify organic adverts & sightings with deterministic ID binding (preserving every distinct lot!)
  const orgMap = new Map(rawOrganics.map((o) => [o.id, o]));
  const imgMap = new Map(candidateImages.map((i) => [i.id, i]));

  let adverts: OsintAdvert[] = [];
  let sightings: OsintSighting[] = [];
  let executiveSummary =
    rawOrganics.length === 0 && verifiedPhotos.length === 0
      ? `No current or historical car adverts, auction lots, forum sightings, or verified photos were found online for ${formatted}.`
      : `Found ${rawOrganics.length} web result(s) and ${verifiedPhotos.length} verified photo(s) referencing ${formatted}; review adverts and sources below.`;

  const resolveImagesForOrg = (
    rawOrg: RawOrganicCandidate,
    preferredImgId?: string,
  ): { imageUrl?: string; thumbnailUrl?: string } => {
    const preferredVerified = preferredImgId ? verifiedPhotoById.get(preferredImgId) : undefined;
    const matchedVerified = rawOrg.matchedImgId
      ? verifiedPhotoById.get(rawOrg.matchedImgId)
      : undefined;
    // Also check if any verified photo was scraped directly from this exact lot URL
    const exactUrlKey = normaliseUrlForDedup(rawOrg.url);
    const samePageVerified = verifiedPhotos.find(
      (p) => normaliseUrlForDedup(p.sourceUrl) === exactUrlKey,
    );
    const preferredRaw = preferredImgId ? imgMap.get(preferredImgId) : undefined;
    const matchedRaw = rawOrg.matchedImgId ? imgMap.get(rawOrg.matchedImgId) : undefined;
    const picked =
      samePageVerified ?? preferredVerified ?? matchedVerified ?? preferredRaw ?? matchedRaw;

    if (picked) {
      return {
        imageUrl: picked.imageUrl,
        thumbnailUrl: picked.thumbnailUrl ?? picked.imageUrl,
      };
    }
    if (rawOrg.scrapedImages[0]) {
      return {
        imageUrl: rawOrg.scrapedImages[0],
        thumbnailUrl: rawOrg.scrapedImages[0],
      };
    }
    return {};
  };

  try {
    const visionHighlights = verifiedPhotos.slice(0, 8).map((p) => ({
      id: p.id,
      status: p.ocrStatus,
      summary: p.visualSummary,
    }));

    const synthesis = await synthesiseOrganicWithGemini(
      formatted,
      normalised,
      discoveredVin,
      body.vehicleContext,
      rawOrganics,
      visionHighlights,
    );

    if (synthesis) {
      const usedOrgIds = new Set<string>();

      for (const adv of synthesis.adverts ?? []) {
        const rawOrg = orgMap.get(adv.orgId);
        if (!rawOrg || usedOrgIds.has(rawOrg.id)) continue;
        usedOrgIds.add(rawOrg.id);

        const resolvedImg = resolveImagesForOrg(rawOrg, adv.imgId);
        const status = VALID_ADVERT_STATUSES.has(adv.status)
          ? adv.status
          : rawOrg.inferredStatus;

        adverts.push({
          id: rawOrg.id,
          title: rawOrg.title,
          platform: adv.platform?.trim() || rawOrg.platform,
          url: rawOrg.url,
          lotNumber: adv.lotNumber?.trim() || rawOrg.lotNumber,
          price: adv.price?.trim() || rawOrg.extractedPrice,
          mileage: adv.mileage?.trim() || rawOrg.extractedMileage,
          status,
          snippet: rawOrg.snippet,
          publishedDate: rawOrg.publishedDate,
          imageUrl: resolvedImg.imageUrl,
          thumbnailUrl: resolvedImg.thumbnailUrl,
          relevanceScore: Math.max(0, Math.min(1, Number(adv.relevanceScore.toFixed(2)))),
          sourceNote: rawOrg.sourceNote,
        });
      }

      for (const s of synthesis.sightings ?? []) {
        const rawOrg = orgMap.get(s.orgId);
        if (!rawOrg || usedOrgIds.has(rawOrg.id)) continue;
        usedOrgIds.add(rawOrg.id);

        const resolvedImg = resolveImagesForOrg(rawOrg, s.imgId);
        const category = VALID_CATEGORIES.has(s.category)
          ? s.category
          : heuristicCategory(rawOrg);

        sightings.push({
          id: rawOrg.id,
          title: rawOrg.title,
          sourceDomain: rawOrg.domain,
          url: rawOrg.url,
          date: rawOrg.publishedDate,
          snippet: rawOrg.snippet,
          category,
          imageUrl: resolvedImg.imageUrl,
          thumbnailUrl: resolvedImg.thumbnailUrl,
          relevanceScore: Math.max(0, Math.min(1, Number(s.relevanceScore.toFixed(2)))),
          sourceNote: rawOrg.sourceNote,
        });
      }

      // Guardrail: if Gemini accidentally skipped additional distinct auction lots on a verified auction site
      // whose title/snippet explicitly contains the full VRM or discovered VIN, preserve them deterministically!
      for (const rawOrg of rawOrganics) {
        if (usedOrgIds.has(rawOrg.id)) continue;
        const text = `${rawOrg.title} ${rawOrg.snippet} ${rawOrg.url}`;
        const exactMatch =
          containsExactFullVrm(text, normalised, formatted) ||
          (discoveredVin ? text.toUpperCase().includes(discoveredVin) : false);
        if (exactMatch && isLikelyAdvertCandidate(rawOrg)) {
          usedOrgIds.add(rawOrg.id);
          const resolvedImg = resolveImagesForOrg(rawOrg);
          adverts.push({
            id: rawOrg.id,
            title: rawOrg.title,
            platform: rawOrg.platform,
            url: rawOrg.url,
            lotNumber: rawOrg.lotNumber,
            price: rawOrg.extractedPrice,
            mileage: rawOrg.extractedMileage,
            status: rawOrg.inferredStatus,
            snippet: rawOrg.snippet,
            publishedDate: rawOrg.publishedDate,
            imageUrl: resolvedImg.imageUrl,
            thumbnailUrl: resolvedImg.thumbnailUrl,
            relevanceScore: 0.85,
            sourceNote: rawOrg.sourceNote,
          });
        }
      }

      adverts.sort((a, b) => b.relevanceScore - a.relevanceScore);
      sightings.sort((a, b) => b.relevanceScore - a.relevanceScore);

      if (synthesis.executiveSummary?.trim()) {
        executiveSummary = synthesis.executiveSummary.trim();
      }
    } else {
      for (const rawOrg of rawOrganics) {
        const resolvedImg = resolveImagesForOrg(rawOrg);
        if (isLikelyAdvertCandidate(rawOrg)) {
          adverts.push({
            id: rawOrg.id,
            title: rawOrg.title,
            platform: rawOrg.platform,
            url: rawOrg.url,
            lotNumber: rawOrg.lotNumber,
            price: rawOrg.extractedPrice,
            mileage: rawOrg.extractedMileage,
            status: rawOrg.inferredStatus,
            snippet: rawOrg.snippet,
            publishedDate: rawOrg.publishedDate,
            imageUrl: resolvedImg.imageUrl,
            thumbnailUrl: resolvedImg.thumbnailUrl,
            relevanceScore: 0.78,
            sourceNote: rawOrg.sourceNote,
          });
        } else {
          sightings.push({
            id: rawOrg.id,
            title: rawOrg.title,
            sourceDomain: rawOrg.domain,
            url: rawOrg.url,
            date: rawOrg.publishedDate,
            snippet: rawOrg.snippet,
            category: heuristicCategory(rawOrg),
            imageUrl: resolvedImg.imageUrl,
            thumbnailUrl: resolvedImg.thumbnailUrl,
            relevanceScore: 0.75,
            sourceNote: rawOrg.sourceNote,
          });
        }
      }
    }
  } catch (err) {
    errors.push({
      source: 'osint',
      message:
        err instanceof Error
          ? `AI classification fallback: ${err.message}`
          : 'AI classification fallback triggered',
    });

    for (const rawOrg of rawOrganics) {
      const resolvedImg = resolveImagesForOrg(rawOrg);
      if (isLikelyAdvertCandidate(rawOrg)) {
        adverts.push({
          id: rawOrg.id,
          title: rawOrg.title,
          platform: rawOrg.platform,
          url: rawOrg.url,
          lotNumber: rawOrg.lotNumber,
          price: rawOrg.extractedPrice,
          mileage: rawOrg.extractedMileage,
          status: rawOrg.inferredStatus,
          snippet: rawOrg.snippet,
          publishedDate: rawOrg.publishedDate,
          imageUrl: resolvedImg.imageUrl,
          thumbnailUrl: resolvedImg.thumbnailUrl,
          relevanceScore: 0.75,
          sourceNote: rawOrg.sourceNote,
        });
      } else {
        sightings.push({
          id: rawOrg.id,
          title: rawOrg.title,
          sourceDomain: rawOrg.domain,
          url: rawOrg.url,
          date: rawOrg.publishedDate,
          snippet: rawOrg.snippet,
          category: heuristicCategory(rawOrg),
          imageUrl: resolvedImg.imageUrl,
          thumbnailUrl: resolvedImg.thumbnailUrl,
          relevanceScore: 0.72,
          sourceNote: rawOrg.sourceNote,
        });
      }
    }
  }

  const mentions: OsintWebMention[] = [
    ...adverts.map(
      (adv): OsintWebMention => ({
        id: adv.id,
        title: adv.title,
        url: adv.url,
        domain: extractDomain(adv.url),
        snippet: adv.snippet,
        publishedDate: adv.publishedDate,
        category:
          adv.status === 'Salvage Auction' || adv.status === 'Salvage / Auction'
            ? 'Salvage Auction'
            : adv.status === 'Enthusiast / Retail Auction'
              ? 'Retail / Enthusiast Auction'
              : 'For Sale Listing',
        relevanceScore: adv.relevanceScore,
        queryBucket:
          adv.status === 'Salvage Auction' ||
          adv.status === 'Salvage / Auction' ||
          adv.status === 'Enthusiast / Retail Auction'
            ? 'auctions_salvage'
            : 'sales_adverts',
        imageUrl: adv.imageUrl,
        thumbnailUrl: adv.thumbnailUrl,
        sourceNote: adv.sourceNote,
      }),
    ),
    ...sightings.map(
      (s): OsintWebMention => ({
        id: s.id,
        title: s.title,
        url: s.url,
        domain: s.sourceDomain,
        snippet: s.snippet,
        publishedDate: s.date,
        category: s.category,
        relevanceScore: s.relevanceScore,
        queryBucket: s.category === 'Forum Mention' ? 'uk_forums' : 'exact_web',
        imageUrl: s.imageUrl,
        thumbnailUrl: s.thumbnailUrl,
        sourceNote: s.sourceNote,
      }),
    ),
  ];

  // Stage C.3: Vehicle-Specific AI Buying Guide
  // 1) Free Scan (`top_3_checks`) runs on EVERY lookup (try/catch -> [] on failure)
  // 2) Paid Full Guide (`premium_full_guide`) runs ONLY when includeFullGuide === true AND entitlement verified
  const guidePromptInput = {
    registration: formatted,
    normalisedRegistration: normalised,
    vehicleContext: body.vehicleContext,
    osintSummary: executiveSummary,
  };

  const top3Checks = await generateTop3Checks(guidePromptInput);
  const isPaidEntitled = paidAccess.allowed;
  let premiumFullGuide: PremiumFullBuyingGuide | null = null;
  let guideCached = false;

  if (body.includeFullGuide === true && isPaidEntitled) {
    const fullResult = await getOrGeneratePremiumFullGuide(guidePromptInput, top3Checks);
    premiumFullGuide = fullResult.guide;
    guideCached = fullResult.cached;
    if (premiumFullGuide && paidAccess.requiresCreditCommit) {
      await commitVehicleCreditUnlock(effectiveUserId, normalised, {
        vin: discoveredVin,
        make: body.vehicleContext?.make,
        year: body.vehicleContext?.yearOfManufacture,
      });
    }
  }

  const fetchedAt = new Date().toISOString();
  const rawCounts = {
    organicConsidered: rawOrganics.length,
    organicRetained: adverts.length + sightings.length,
    advertsFound: adverts.length,
    sightingsFound: sightings.length,
    imagesFound: verifiedPhotos.length,
  };

  // Persist to 24-hour cache (only when no fatal upstream error wiped results)
  if (errors.length === 0 || adverts.length > 0 || sightings.length > 0 || verifiedPhotos.length > 0) {
    await writeOsintCache(
      normalised,
      {
        discoveredVin,
        executiveSummary,
        top_3_checks: top3Checks,
        adverts,
        sightings,
        mentions,
        photos: verifiedPhotos,
        rawCounts,
        errors,
        fetchedAt,
      },
      make,
      body.vehicleContext?.yearOfManufacture,
    );
  }

  await logApiUsage({
    userId: effectiveUserId,
    functionName: 'vehicle-osint',
    provider: 'serper_gemini',
    vrm: normalised,
    statusCode: 200,
    latencyMs: Date.now() - startedAt,
    estCostPence: 2.5,
  });

  const response: VehicleOsintResult = {
    vrm: formatted,
    normalisedVrm: normalised,
    discoveredVin,
    executiveSummary,
    top_3_checks: top3Checks,
    premium_full_guide: premiumFullGuide,
    ...(premiumFullGuide ? { guide_cached: guideCached } : {}),
    adverts,
    sightings,
    mentions,
    photos: verifiedPhotos,
    rawCounts,
    errors,
    fetchedAt,
  };

  return jsonResponse(response);
});
