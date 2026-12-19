import type {
  DvlaVehicleRecord,
  DvsaMotHistoryRecord,
  ExtractedPlate,
  OsintAdvert,
  OsintPhotoResult,
  OsintSighting,
  OsintWebMention,
  PremiumFullBuyingGuide,
  VehicleLookupResponse,
  VehicleOsintResponse,
} from '../types/plateIntel';
import { evaluateRedFlags } from './redFlagEngine';
import { formatUkVrm, hasAmbiguousPlateChars, normaliseVrm } from './vrm';

/**
 * Generates crisp inline SVG vehicle photography cards so mock OSINT photo grids
 * and lightbox previews render reliably offline and in any preview environment.
 */
function makePhotoSvgDataUrl(opts: {
  vrm: string;
  title: string;
  subtitle: string;
  accent: string;
  bgFrom: string;
  bgTo: string;
  badge: string;
}): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520">
    <defs>
      <linearGradient id="studioBg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#F8FAFC"/>
        <stop offset="72%" stop-color="#EBF0F7"/>
        <stop offset="100%" stop-color="#DCE4F0"/>
      </linearGradient>
    </defs>
    <rect width="800" height="520" fill="url(#studioBg)"/>
    <!-- Soft floor shadow -->
    <ellipse cx="408" cy="368" rx="300" ry="22" fill="#0F172A" fill-opacity="0.10"/>
    <!-- Clean modern vehicle silhouette -->
    <path d="M125 320 L165 250 C188 215 245 190 320 186 L495 186 C560 188 612 216 645 254 L680 282 C692 292 696 306 694 322 L688 336 L122 336 Z" fill="#FFFFFF" stroke="${opts.accent}" stroke-width="4"/>
    <path d="M235 250 L275 205 L475 205 L535 250 Z" fill="#E2E8F0" stroke="#94A3B8" stroke-width="2"/>
    <circle cx="242" cy="338" r="46" fill="#1E293B" stroke="#FFFFFF" stroke-width="6"/>
    <circle cx="242" cy="338" r="22" fill="#E2E8F0" stroke="#64748B" stroke-width="3"/>
    <circle cx="578" cy="338" r="46" fill="#1E293B" stroke="#FFFFFF" stroke-width="6"/>
    <circle cx="578" cy="338" r="22" fill="#E2E8F0" stroke="#64748B" stroke-width="3"/>
    <!-- UK Yellow Plate -->
    <rect x="305" y="274" width="190" height="44" rx="8" fill="#FFD426" stroke="#0F172A" stroke-opacity="0.2" stroke-width="2"/>
    <rect x="307" y="276" width="24" height="40" rx="6" fill="#1849C6"/>
    <text x="319" y="308" fill="#FFFFFF" font-family="system-ui, sans-serif" font-size="10" font-weight="800" text-anchor="middle">UK</text>
    <text x="412" y="303" fill="#0F172A" font-family="ui-monospace, monospace" font-size="22" font-weight="900" letter-spacing="2" text-anchor="middle">${opts.vrm}</text>
    <!-- Top category pill -->
    <rect x="28" y="24" width="200" height="34" rx="17" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1.5"/>
    <circle cx="48" cy="41" r="5" fill="${opts.accent}"/>
    <text x="62" y="46" fill="#0F172A" font-family="system-ui, sans-serif" font-size="13" font-weight="700">${opts.badge}</text>
    <!-- Clean light footer -->
    <rect x="0" y="424" width="800" height="96" fill="#FFFFFF" fill-opacity="0.95"/>
    <line x1="0" y1="424" x2="800" y2="424" stroke="#E2E8F0" stroke-width="1"/>
    <text x="32" y="462" fill="#0F172A" font-family="system-ui, sans-serif" font-size="20" font-weight="700">${opts.title}</text>
    <text x="32" y="490" fill="#64748B" font-family="system-ui, sans-serif" font-size="14">${opts.subtitle}</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Demo multi-plate extraction fixture simulating a busy UK forecourt / car park photo
 * containing 3 vehicles at varying angles & clarity.
 */
export const DEMO_EXTRACTED_PLATES: ExtractedPlate[] = [
  {
    rawText: 'YN67 KXF',
    normalised: 'YN67KXF',
    formatted: 'YN67 KXF',
    confidence: 0.99,
    vehicleHint: 'Silverstone Blue BMW M3 Competition (foreground centre)',
    ambiguousChars: false,
  },
  {
    rawText: 'BD15 VTR',
    normalised: 'BD15VTR',
    formatted: 'BD15 VTR',
    confidence: 0.95,
    vehicleHint: 'Nardo Grey Audi S3 Sportback (left bay, angled)',
    ambiguousChars: false,
  },
  {
    rawText: 'GX19 PW0',
    normalised: 'GX19PWO',
    formatted: 'GX19 PWO',
    confidence: 0.84,
    vehicleHint: 'Black Ford Ranger Wildtrak (background right, partial glare)',
    ambiguousChars: true,
  },
];

interface MockVehicleBundle {
  dvla: DvlaVehicleRecord;
  dvsa: DvsaMotHistoryRecord;
  executiveSummary: string;
  mentions: OsintWebMention[];
  photos: OsintPhotoResult[];
}

const REFERENCE_DATE = new Date('2026-12-14T00:00:00Z');

const MOCK_BUNDLES: Record<string, MockVehicleBundle> = {
  YN67KXF: {
    dvla: {
      registrationNumber: 'YN67KXF',
      make: 'BMW',
      colour: 'BLUE',
      fuelType: 'PETROL',
      engineCapacity: 2979,
      yearOfManufacture: 2017,
      monthOfFirstRegistration: '2017-10',
      taxStatus: 'Taxed',
      taxDueDate: '2027-09-01',
      motStatus: 'Valid',
      motExpiryDate: '2027-10-14',
      dateOfLastV5CIssued: '2026-10-22', // 53 days ago -> triggers Recent V5C warning!
      markedForExport: false,
      wheelplan: '2 AXLE RIGID BODY',
      co2Emissions: 194,
      euroStatus: 'EURO 6',
    },
    dvsa: {
      registration: 'YN67KXF',
      make: 'BMW',
      model: 'M3 COMPETITION PACK (F80)',
      firstUsedDate: '2017-10-18',
      fuelType: 'Petrol',
      primaryColour: 'Blue',
      motTests: [
        {
          completedDate: '2026-10-12T10:22:00Z',
          testResult: 'PASSED',
          expiryDate: '2027-10-14',
          odometerValue: 46820,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '749201846211',
          defects: [
            {
              text: 'Nearside Rear Tyre worn close to legal limit/worn on edge 285/30 R20 Michelin PS4S (5.2.3 (e))',
              type: 'ADVISORY',
              dangerous: false,
            },
          ],
        },
        {
          completedDate: '2025-10-14T14:05:00Z',
          testResult: 'PASSED',
          expiryDate: '2026-10-14',
          odometerValue: 41290,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '618304771920',
          defects: [],
        },
        {
          completedDate: '2024-10-11T09:40:00Z',
          testResult: 'PASSED',
          expiryDate: '2025-10-14',
          odometerValue: 35610,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '529184003812',
          defects: [
            {
              text: 'Front Brake pad(s) wearing thin (1.1.13 (a) (ii))',
              type: 'MINOR',
              dangerous: false,
            },
          ],
        },
        {
          completedDate: '2023-10-15T11:18:00Z',
          testResult: 'PASSED',
          expiryDate: '2024-10-14',
          odometerValue: 29450,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '482910384756',
          defects: [],
        },
        {
          completedDate: '2022-10-10T15:30:00Z',
          testResult: 'PASSED',
          expiryDate: '2023-10-14',
          odometerValue: 23800,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '391827465019',
          defects: [],
        },
        {
          completedDate: '2021-10-14T08:50:00Z',
          testResult: 'PASSED',
          expiryDate: '2022-10-14',
          odometerValue: 18110,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '284756190283',
          defects: [],
        },
      ],
    },
    executiveSummary:
      'Enthusiast-owned Silverstone Blue F80 M3 Competition documented extensively on M3Cutters and PistonHeads, including a preventative crank hub upgrade at Litchfield in 2024 and two Donington Park track sessions. Previously sold via Collecting Cars in Sept 2026 for £34,750, aligning with the recent October 2026 V5C keeper change.',
    mentions: [
      {
        id: 'yn67-m1',
        title: 'F80 M3 Comp Build Thread — Silverstone Blue YN67 KXF (Crank Hub + Ohlins)',
        url: 'https://forums.m3cutters.co.uk/threads/f80-m3-comp-yn67kxf-build.268419/',
        domain: 'forums.m3cutters.co.uk',
        snippet:
          'Picked up YN67 KXF back in 2022 with 21k miles. Just had the 4-pin crank hub capture plate and Ohlins Road & Track coilovers fitted at Litchfield; geometry set for fast road + occasional Donington days.',
        publishedDate: '2024-06-18',
        category: 'Forum Mention',
        relevanceScore: 0.99,
        queryBucket: 'uk_forums',
      },
      {
        id: 'yn67-m2',
        title: '2017 BMW M3 Competition (F80) — Sold for £34,750 | Collecting Cars',
        url: 'https://collectingcars.com/for-sale/2017-bmw-m3-competition-yn67-kxf',
        domain: 'collectingcars.com',
        snippet:
          'Finished in Silverstone II Metallic over Black Merino leather. Registration YN67KXF accompanied by full BMW & specialist history, M Performance carbon splitter, and recent Michelin PS4S tyres. Hammer price £34,750.',
        publishedDate: '2026-09-29',
        category: 'Retail / Enthusiast Auction',
        relevanceScore: 0.98,
        queryBucket: 'auctions_salvage',
      },
      {
        id: 'yn67-m3',
        title: 'Readers Cars: Living with an F80 M3 Comp — Page 4 | PistonHeads',
        url: 'https://www.pistonheads.com/gassing/topic.asp?h=0&t=2098412',
        domain: 'pistonheads.com',
        snippet:
          'Spotted YN67 KXF at Caffeine & Machine last Sunday morning — sounds mega with the equal-length midpipe, paintwork looked spotless in the sun.',
        publishedDate: '2025-07-14',
        category: 'Spotted / Social',
        relevanceScore: 0.94,
        queryBucket: 'uk_forums',
      },
      {
        id: 'yn67-m4',
        title: 'Donington Park Evening Track Session Gallery — 19 May 2025',
        url: 'https://www.javelintrackdays.co.uk/galleries/donington-may-2025/yn67kxf',
        domain: 'javelintrackdays.co.uk',
        snippet:
          'Pit lane and Craner Curves action shots featuring Silverstone Blue BMW M3 YN67 KXF running standard 666M 20-inch wheels.',
        publishedDate: '2025-05-20',
        category: 'Spotted / Social',
        relevanceScore: 0.91,
        queryBucket: 'exact_web',
      },
    ],
    photos: [
      {
        id: 'yn67-p1',
        title: 'Collecting Cars Studio Front 3/4 — YN67 KXF',
        thumbnailUrl: makePhotoSvgDataUrl({
          vrm: 'YN67 KXF',
          title: '2017 BMW M3 Competition — Collecting Cars Auction',
          subtitle: 'collectingcars.com · Sold £34,750 · Sep 2026',
          accent: '#38bdf8',
          bgFrom: '#0f172a',
          bgTo: '#0c4a6e',
          badge: 'AUCTION ARCHIVE',
        }),
        imageUrl: makePhotoSvgDataUrl({
          vrm: 'YN67 KXF',
          title: '2017 BMW M3 Competition — Collecting Cars Auction',
          subtitle: 'collectingcars.com · Sold £34,750 · Sep 2026',
          accent: '#38bdf8',
          bgFrom: '#0f172a',
          bgTo: '#0c4a6e',
          badge: 'AUCTION ARCHIVE',
        }),
        sourceUrl: 'https://collectingcars.com/for-sale/2017-bmw-m3-competition-yn67-kxf',
        sourceDomain: 'collectingcars.com',
        domain: 'collectingcars.com',
        ocrStatus: 'exact_plate_match',
        detectedPlates: ['YN67KXF'],
        confidence: 0.98,
        visualSummary: 'Silverstone Blue BMW M3 Competition front 3/4 studio auction shot; front plate YN67 KXF clearly legible.',
        fetchedFrom: 'full',
        width: 800,
        height: 520,
      },
      {
        id: 'yn67-p2',
        title: 'Donington Park Craner Curves — Track Day Shot',
        thumbnailUrl: makePhotoSvgDataUrl({
          vrm: 'YN67 KXF',
          title: 'Donington Park Evening Session — Track Gallery',
          subtitle: 'javelintrackdays.co.uk · May 2025 · 666M Alloys',
          accent: '#34d399',
          bgFrom: '#020617',
          bgTo: '#064e3b',
          badge: 'TRACK SPOTTED',
        }),
        imageUrl: makePhotoSvgDataUrl({
          vrm: 'YN67 KXF',
          title: 'Donington Park Evening Session — Track Gallery',
          subtitle: 'javelintrackdays.co.uk · May 2025 · 666M Alloys',
          accent: '#34d399',
          bgFrom: '#020617',
          bgTo: '#064e3b',
          badge: 'TRACK SPOTTED',
        }),
        sourceUrl: 'https://www.javelintrackdays.co.uk/galleries/donington-may-2025/yn67kxf',
        sourceDomain: 'javelintrackdays.co.uk',
        domain: 'javelintrackdays.co.uk',
        ocrStatus: 'exact_plate_match',
        detectedPlates: ['YN67KXF'],
        confidence: 0.94,
        visualSummary: 'Blue F80 BMW M3 cornering at Donington Park track day with YN67 KXF front registration visible.',
        fetchedFrom: 'full',
        width: 800,
        height: 520,
      },
      {
        id: 'yn67-p3',
        title: 'M3Cutters Build Thread — Ohlins & Geometry Setup',
        thumbnailUrl: makePhotoSvgDataUrl({
          vrm: 'YN67 KXF',
          title: 'M3Cutters Build Journal — Litchfield Workshop',
          subtitle: 'forums.m3cutters.co.uk · Crank Hub + Ohlins R&T',
          accent: '#818cf8',
          bgFrom: '#0f172a',
          bgTo: '#1e1b4b',
          badge: 'FORUM BUILD',
        }),
        imageUrl: makePhotoSvgDataUrl({
          vrm: 'YN67 KXF',
          title: 'M3Cutters Build Journal — Litchfield Workshop',
          subtitle: 'forums.m3cutters.co.uk · Crank Hub + Ohlins R&T',
          accent: '#818cf8',
          bgFrom: '#0f172a',
          bgTo: '#1e1b4b',
          badge: 'FORUM BUILD',
        }),
        sourceUrl: 'https://forums.m3cutters.co.uk/threads/f80-m3-comp-yn67kxf-build.268419/',
        sourceDomain: 'forums.m3cutters.co.uk',
        domain: 'forums.m3cutters.co.uk',
        ocrStatus: 'vehicle_visual_match',
        detectedPlates: [],
        confidence: 0.86,
        visualSummary: 'Silverstone Blue F80 M3 in specialist workshop bay during Ohlins suspension install; plate outside frame.',
        fetchedFrom: 'thumbnail',
        width: 800,
        height: 520,
      },
    ],
  },

  BD15VTR: {
    dvla: {
      registrationNumber: 'BD15VTR',
      make: 'AUDI',
      colour: 'GREY',
      fuelType: 'PETROL',
      engineCapacity: 1984,
      yearOfManufacture: 2015,
      monthOfFirstRegistration: '2015-05',
      taxStatus: 'Untaxed',
      taxDueDate: '2026-04-01',
      motStatus: 'Not valid',
      motExpiryDate: '2026-05-19',
      dateOfLastV5CIssued: '2026-11-04', // 40 days ago -> recent V5C
      markedForExport: false,
      wheelplan: '2 AXLE RIGID BODY',
      co2Emissions: 159,
      euroStatus: 'EURO 6',
    },
    dvsa: {
      registration: 'BD15VTR',
      make: 'AUDI',
      model: 'S3 TFSI QUATTRO SPORTBACK',
      firstUsedDate: '2015-05-22',
      fuelType: 'Petrol',
      primaryColour: 'Grey',
      motTests: [
        {
          completedDate: '2025-05-19T16:12:00Z',
          testResult: 'PASSED',
          expiryDate: '2026-05-19',
          odometerValue: 61400, // CLOCKED! Dropped from 84,210 mi!
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '882741029384',
          defects: [
            {
              text: 'Offside Front Suspension arm pin or bush worn but not resulting in excessive movement (5.3.4 (a) (i))',
              type: 'ADVISORY',
              dangerous: false,
            },
          ],
        },
        {
          completedDate: '2025-05-16T09:10:00Z',
          testResult: 'FAILED',
          odometerValue: 61392,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '882741029110',
          defects: [
            {
              text: 'Nearside Front Tyre tread depth below requirements of 1.6mm (5.2.3 (e))',
              type: 'DANGEROUS',
              dangerous: true,
            },
            {
              text: 'Engine MIL inoperative or indicates a malfunction (8.2.1.2 (h))',
              type: 'MAJOR',
              dangerous: false,
            },
            {
              text: 'Offside Headlamp aim projected beam image is obviously incorrect (4.1.2 (c))',
              type: 'MAJOR',
              dangerous: false,
            },
          ],
        },
        {
          completedDate: '2024-05-20T13:45:00Z',
          testResult: 'PASSED',
          expiryDate: '2025-05-19',
          odometerValue: 84210,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '719283746510',
          defects: [
            {
              text: 'Rear Brake disc worn, pitted or scored, but not seriously weakened (1.1.14 (a) (ii))',
              type: 'ADVISORY',
              dangerous: false,
            },
          ],
        },
        {
          completedDate: '2023-05-18T11:02:00Z',
          testResult: 'PASSED',
          expiryDate: '2024-05-19',
          odometerValue: 73840,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '601928374651',
          defects: [],
        },
        {
          completedDate: '2022-05-15T10:25:00Z',
          testResult: 'PASSED',
          expiryDate: '2023-05-19',
          odometerValue: 62150,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '510928374650',
          defects: [],
        },
      ],
    },
    executiveSummary:
      'HIGH RISK: Recorded as a Copart UK Category S structural salvage lot in January 2025 (front-right corner impact, recorded at 87,940 miles) before reappearing with a 22,810-mile odometer rollback at its May 2025 MOT. Currently untaxed with an expired MOT and a recent November 2026 V5C reissue.',
    mentions: [
      {
        id: 'bd15-m1',
        title: 'Lot #59184225 — 2015 AUDI S3 QUATTRO (BD15 VTR) | Copart UK Salvage',
        url: 'https://www.copart.co.uk/lot/59184225/2015-audi-s3-bd15vtr',
        domain: 'copart.co.uk',
        snippet:
          'Category S Structural Damage — Primary Damage: Front End / Offside Quarter. Odometer: 87,940 mi (Actual). VRM BD15 VTR located at Copart Wolverhampton yard. Run & Drive: No.',
        publishedDate: '2025-01-14',
        category: 'Salvage Auction',
        relevanceScore: 0.99,
        queryBucket: 'auctions_salvage',
      },
      {
        id: 'bd15-m2',
        title: 'PSA: Check history on Nardo Grey Audi S3 BD15VTR on Marketplace! | Reddit r/CarTalkUK',
        url: 'https://www.reddit.com/r/CarTalkUK/comments/1k892xz/audi_s3_bd15vtr_clocked_cat_s/',
        domain: 'reddit.com',
        snippet:
          'Seller advertised BD15VTR as "HPI clear, 62k genuine miles" in Birmingham, but MOT history clearly shows 84k miles in 2024 and Copart archive still has the crashed Cat S photos.',
        publishedDate: '2026-07-03',
        category: 'Forum Mention',
        relevanceScore: 0.97,
        queryBucket: 'uk_forums',
      },
      {
        id: 'bd15-m3',
        title: '2015 Audi S3 2.0 TFSI Quattro Sportback — 62,000 miles — £13,495',
        url: 'https://www.ebay.co.uk/itm/296481920311',
        domain: 'ebay.co.uk',
        snippet:
          'Stunning Nardo Grey Audi S3 Sportback BD15 VTR, Stage 1 remap, black pack, fresh service. Listing ended early by seller.',
        publishedDate: '2026-06-28',
        category: 'For Sale Listing',
        relevanceScore: 0.93,
        queryBucket: 'auctions_salvage',
      },
    ],
    photos: [
      {
        id: 'bd15-p1',
        title: 'Copart Yard Archive — Front Offside Impact (Cat S)',
        thumbnailUrl: makePhotoSvgDataUrl({
          vrm: 'BD15 VTR',
          title: 'Copart Wolverhampton — Cat S Structural Lot #59184225',
          subtitle: 'copart.co.uk · Jan 2025 · 87,940 mi recorded',
          accent: '#f43f5e',
          bgFrom: '#1c0a10',
          bgTo: '#4c0519',
          badge: 'SALVAGE · CAT S',
        }),
        imageUrl: makePhotoSvgDataUrl({
          vrm: 'BD15 VTR',
          title: 'Copart Wolverhampton — Cat S Structural Lot #59184225',
          subtitle: 'copart.co.uk · Jan 2025 · 87,940 mi recorded',
          accent: '#f43f5e',
          bgFrom: '#1c0a10',
          bgTo: '#4c0519',
          badge: 'SALVAGE · CAT S',
        }),
        sourceUrl: 'https://www.copart.co.uk/lot/59184225/2015-audi-s3-bd15vtr',
        sourceDomain: 'copart.co.uk',
        domain: 'copart.co.uk',
        ocrStatus: 'exact_plate_match',
        detectedPlates: ['BD15VTR'],
        confidence: 0.97,
        visualSummary: 'Nardo Grey Audi S3 Sportback in Copart salvage yard with offside front corner impact; plate BD15 VTR clearly visible.',
        fetchedFrom: 'full',
        width: 800,
        height: 520,
      },
      {
        id: 'bd15-p2',
        title: 'Cached Classified Advert — Post-Repair Forecourt Photo',
        thumbnailUrl: makePhotoSvgDataUrl({
          vrm: 'BD15 VTR',
          title: 'eBay Motors Cached Listing — Advertised at 62k Miles',
          subtitle: 'ebay.co.uk · Jun 2026 · Discrepancy vs 2024 MOT',
          accent: '#fbbf24',
          bgFrom: '#1c1917',
          bgTo: '#451a03',
          badge: 'CACHED LISTING',
        }),
        imageUrl: makePhotoSvgDataUrl({
          vrm: 'BD15 VTR',
          title: 'eBay Motors Cached Listing — Advertised at 62k Miles',
          subtitle: 'ebay.co.uk · Jun 2026 · Discrepancy vs 2024 MOT',
          accent: '#fbbf24',
          bgFrom: '#1c1917',
          bgTo: '#451a03',
          badge: 'CACHED LISTING',
        }),
        sourceUrl: 'https://www.ebay.co.uk/itm/296481920311',
        sourceDomain: 'ebay.co.uk',
        domain: 'ebay.co.uk',
        ocrStatus: 'partial_plate_match',
        detectedPlates: ['BD15VT'],
        confidence: 0.85,
        visualSummary: 'Repaired Nardo Grey Audi S3 Sportback parked on dealer forecourt; plate partially angled showing BD15 VT.',
        fetchedFrom: 'thumbnail',
        width: 800,
        height: 520,
      },
    ],
  },

  GX19PWO: {
    dvla: {
      registrationNumber: 'GX19PWO',
      make: 'FORD',
      colour: 'BLACK',
      fuelType: 'DIESEL',
      engineCapacity: 3198,
      yearOfManufacture: 2019,
      monthOfFirstRegistration: '2019-03',
      taxStatus: 'SORN',
      motStatus: 'Valid',
      motExpiryDate: '2027-03-27',
      dateOfLastV5CIssued: '2024-02-11',
      markedForExport: false,
      wheelplan: '2 AXLE RIGID BODY',
      co2Emissions: 228,
      euroStatus: 'EURO 6',
    },
    dvsa: {
      registration: 'GX19PWO',
      make: 'FORD',
      model: 'RANGER WILDTRAK 3.2 TDCI 4X4',
      firstUsedDate: '2019-03-28',
      fuelType: 'Diesel',
      primaryColour: 'Black',
      motTests: [
        {
          completedDate: '2026-03-24T11:30:00Z',
          testResult: 'PASSED',
          expiryDate: '2027-03-27',
          odometerValue: 96410,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '912038475612',
          defects: [
            {
              text: 'Rear Subframe corroded but not seriously weakened (5.3.3 (b) (i))',
              type: 'ADVISORY',
              dangerous: false,
            },
            {
              text: 'Nearside Rear Chassis rail surface corrosion around leaf spring hanger (6.1.1 (c) (i))',
              type: 'ADVISORY',
              dangerous: false,
            },
          ],
        },
        {
          completedDate: '2025-03-22T09:15:00Z',
          testResult: 'PASSED',
          expiryDate: '2026-03-27',
          odometerValue: 81920,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '801928374112',
          defects: [
            {
              text: 'Rear Subframe and underside chassis rails showing early surface corrosion (5.3.3 (b) (i))',
              type: 'ADVISORY',
              dangerous: false,
            },
          ],
        },
        {
          completedDate: '2024-03-20T14:50:00Z',
          testResult: 'PASSED',
          expiryDate: '2025-03-27',
          odometerValue: 64300,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '701928374901',
          defects: [
            {
              text: 'Underside floor pan and crossmember surface rust noted (6.1.1 (c) (i))',
              type: 'ADVISORY',
              dangerous: false,
            },
          ],
        },
        {
          completedDate: '2023-03-21T10:10:00Z',
          testResult: 'PASSED',
          expiryDate: '2024-03-27',
          odometerValue: 48120,
          odometerUnit: 'MI',
          odometerResultType: 'READ',
          motTestNumber: '601928374220',
          defects: [],
        },
      ],
    },
    executiveSummary:
      'Commercial-use Ford Ranger Wildtrak 3.2 previously listed on AutoTrader in Cornwall (likely explaining the recurring underside/chassis corrosion advisories across 3 consecutive MOTs). Currently declared SORN while awaiting commercial stock disposal.',
    mentions: [
      {
        id: 'gx19-m1',
        title: 'Ford Ranger 3.2 TDCi Wildtrak Double Cab — GX19 PWO | AutoTrader Commercial',
        url: 'https://www.autotrader.co.uk/van-details/20261019482716',
        domain: 'autotrader.co.uk',
        snippet:
          '2019 (19) Ford Ranger Wildtrak 3.2 Auto in Shadow Black, reg GX19 PWO, roller shutter, towbar fitted, 96k miles, NO VAT. Located Truro, Cornwall.',
        publishedDate: '2026-10-19',
        category: 'For Sale Listing',
        relevanceScore: 0.96,
        queryBucket: 'auctions_salvage',
      },
      {
        id: 'gx19-m2',
        title: 'UK Ranger Owners Club — Chassis Waxoyl / Underseal Recommendations',
        url: 'https://www.ukrangerowners.co.uk/threads/underseal-before-winter.18402/',
        domain: 'ukrangerowners.co.uk',
        snippet:
          'Coastal driving in Cornwall chewed through the factory paint on my 19-plate GX19PWO rear crossmember — definitely get Lanoguard or Dinitrol on early.',
        publishedDate: '2024-11-08',
        category: 'Forum Mention',
        relevanceScore: 0.92,
        queryBucket: 'uk_forums',
      },
    ],
    photos: [
      {
        id: 'gx19-p1',
        title: 'AutoTrader Commercial Listing — Shadow Black Wildtrak',
        thumbnailUrl: makePhotoSvgDataUrl({
          vrm: 'GX19 PWO',
          title: '2019 Ford Ranger Wildtrak 3.2 — AutoTrader Vans',
          subtitle: 'autotrader.co.uk · Truro, Cornwall · 96k mi',
          accent: '#f59e0b',
          bgFrom: '#0f172a',
          bgTo: '#292524',
          badge: 'FOR SALE ARCHIVE',
        }),
        imageUrl: makePhotoSvgDataUrl({
          vrm: 'GX19 PWO',
          title: '2019 Ford Ranger Wildtrak 3.2 — AutoTrader Vans',
          subtitle: 'autotrader.co.uk · Truro, Cornwall · 96k mi',
          accent: '#f59e0b',
          bgFrom: '#0f172a',
          bgTo: '#292524',
          badge: 'FOR SALE ARCHIVE',
        }),
        sourceUrl: 'https://www.autotrader.co.uk/van-details/20261019482716',
        sourceDomain: 'autotrader.co.uk',
        domain: 'autotrader.co.uk',
        ocrStatus: 'exact_plate_match',
        detectedPlates: ['GX19PWO'],
        confidence: 0.96,
        visualSummary: 'Black Ford Ranger Wildtrak Double Cab on commercial dealer forecourt; front plate GX19 PWO clearly legible.',
        fetchedFrom: 'thumbnail',
        width: 800,
        height: 520,
      },
    ],
  },
};

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Generates deterministic, realistic UK DVLA + DVSA + OSINT mock data for any arbitrary VRM
 * entered by the user during Phase 1 testing.
 */
function buildDynamicMockBundle(rawVrm: string): MockVehicleBundle {
  const clean = normaliseVrm(rawVrm);
  const formatted = formatUkVrm(clean);
  const seed = hashString(clean);

  const catalog = [
    { make: 'PORSCHE', model: '911 CARRERA S (991.2)', colour: 'SILVER', fuel: 'PETROL', cc: 2981, co2: 174 },
    { make: 'VOLKSWAGEN', model: 'GOLF GTI CLUBSPORT', colour: 'WHITE', fuel: 'PETROL', cc: 1984, co2: 162 },
    { make: 'MERCEDES-BENZ', model: 'C63 AMG PREMIUM', colour: 'BLACK', fuel: 'PETROL', cc: 3982, co2: 209 },
    { make: 'LAND ROVER', model: 'DEFENDER 110 D250 SE', colour: 'GREEN', fuel: 'DIESEL', cc: 2997, co2: 230 },
    { make: 'TOYOTA', model: 'GR YARIS CIRCUIT PACK', colour: 'RED', fuel: 'PETROL', cc: 1618, co2: 186 },
  ] as const;

  const picked = catalog[seed % catalog.length] ?? catalog[0];
  const year = 2016 + (seed % 7);
  const baseMileage = 18000 + (seed % 42000);
  const annualMiles = 6200 + (seed % 5800);

  const motTests = [0, 1, 2, 3].map((offset) => {
    const testYear = 2026 - offset;
    const odo = Math.max(4500, baseMileage - offset * annualMiles);
    return {
      completedDate: `${testYear}-06-14T10:15:00Z`,
      testResult: 'PASSED' as const,
      expiryDate: `${testYear + 1}-06-15`,
      odometerValue: odo,
      odometerUnit: 'MI' as const,
      odometerResultType: 'READ' as const,
      motTestNumber: `${400000000000 + (seed % 500000000000) + offset}`,
      defects:
        offset === 0
          ? [
              {
                text: 'Offside Front Brake pad(s) wearing thin (1.1.13 (a) (ii))',
                type: 'ADVISORY' as const,
                dangerous: false,
              },
            ]
          : [],
    };
  });

  const dvla: DvlaVehicleRecord = {
    registrationNumber: clean,
    make: picked.make,
    colour: picked.colour,
    fuelType: picked.fuel,
    engineCapacity: picked.cc,
    yearOfManufacture: year,
    monthOfFirstRegistration: `${year}-06`,
    taxStatus: 'Taxed',
    taxDueDate: '2027-06-01',
    motStatus: 'Valid',
    motExpiryDate: '2027-06-15',
    dateOfLastV5CIssued: `${Math.min(2025, year + 2)}-04-12`,
    markedForExport: false,
    wheelplan: '2 AXLE RIGID BODY',
    co2Emissions: picked.co2,
    euroStatus: 'EURO 6',
  };

  const dvsa: DvsaMotHistoryRecord = {
    registration: clean,
    make: picked.make,
    model: picked.model,
    firstUsedDate: `${year}-06-15`,
    fuelType: picked.fuel,
    primaryColour: picked.colour,
    motTests,
  };

  return {
    dvla,
    dvsa,
    executiveSummary: `${year} ${picked.make} ${picked.model} (${formatted}) shows a clean UK MOT trajectory with consistent annual mileage and no salvage/auction write-off hits. One historical enthusiast forum spotting and a previous dealership classified listing were indexed.`,
    mentions: [
      {
        id: `${clean}-m1`,
        title: `${year} ${picked.make} ${picked.model} — Dealer Stock Archive (${formatted})`,
        url: `https://www.autotrader.co.uk/car-details/mock-${clean.toLowerCase()}`,
        domain: 'autotrader.co.uk',
        snippet: `Finished in ${picked.colour}, registration ${formatted} offered with full service portfolio, two keys, and HPI clear certificate.`,
        publishedDate: '2025-03-11',
        category: 'For Sale Listing',
        relevanceScore: 0.93,
        queryBucket: 'auctions_salvage',
      },
      {
        id: 'pistonheads-spot-' + clean,
        title: `Sunday Service Spotted Thread — ${picked.make} ${picked.model} (${formatted})`,
        url: `https://www.pistonheads.com/gassing/topic.asp?vrm=${clean}`,
        domain: 'pistonheads.com',
        snippet: `Clean ${picked.colour.toLowerCase()} ${picked.make} ${picked.model} wearing ${formatted} parked up near Bicester Heritage.`,
        publishedDate: '2025-08-24',
        category: 'Spotted / Social',
        relevanceScore: 0.88,
        queryBucket: 'uk_forums',
      },
    ],
    photos: [
      {
        id: `${clean}-p1`,
        title: `${year} ${picked.make} ${picked.model} — Forecourt Archive`,
        thumbnailUrl: makePhotoSvgDataUrl({
          vrm: formatted,
          title: `${year} ${picked.make} ${picked.model}`,
          subtitle: `autotrader.co.uk · Indexed Dealer Photo · ${picked.colour}`,
          accent: '#38bdf8',
          bgFrom: '#0f172a',
          bgTo: '#1e293b',
          badge: 'INDEXED PHOTO',
        }),
        imageUrl: makePhotoSvgDataUrl({
          vrm: formatted,
          title: `${year} ${picked.make} ${picked.model}`,
          subtitle: `autotrader.co.uk · Indexed Dealer Photo · ${picked.colour}`,
          accent: '#38bdf8',
          bgFrom: '#0f172a',
          bgTo: '#1e293b',
          badge: 'INDEXED PHOTO',
        }),
        sourceUrl: `https://www.autotrader.co.uk/car-details/mock-${clean.toLowerCase()}`,
        sourceDomain: 'autotrader.co.uk',
        domain: 'autotrader.co.uk',
        ocrStatus: 'exact_plate_match',
        detectedPlates: [clean],
        confidence: 0.95,
        visualSummary: `${picked.colour} ${picked.make} ${picked.model} parked on UK forecourt with registration ${formatted} legible.`,
        fetchedFrom: 'thumbnail',
        width: 800,
        height: 520,
      },
    ],
  };
}

export function getMockVehicleLookup(rawVrm: string): VehicleLookupResponse {
  const clean = normaliseVrm(rawVrm);
  const bundle = MOCK_BUNDLES[clean] ?? buildDynamicMockBundle(clean);
  const redFlags = evaluateRedFlags(bundle.dvla, bundle.dvsa, REFERENCE_DATE);

  return {
    vrm: formatUkVrm(clean),
    normalisedVrm: clean,
    dvla: bundle.dvla,
    dvsa: bundle.dvsa,
    redFlags,
    errors: [],
    fetchedAt: new Date().toISOString(),
  };
}

function detectMockPlatform(domain: string): string {
  if (domain.includes('autotrader')) return 'Auto Trader';
  if (domain.includes('collectingcars')) return 'Collecting Cars';
  if (domain.includes('copart')) return 'Copart UK';
  if (domain.includes('ebay')) return 'eBay Motors';
  if (domain.includes('carandclassic')) return 'Car & Classic';
  if (domain.includes('pistonheads')) return 'PistonHeads';
  return domain;
}

export function getMockVehicleOsint(
  rawVrm: string,
  includeFullGuide = false,
): VehicleOsintResponse {
  const clean = normaliseVrm(rawVrm);
  const bundle = MOCK_BUNDLES[clean] ?? buildDynamicMockBundle(clean);
  const make = bundle.dvla.make;
  const model = bundle.dvsa.model;
  const fuel = bundle.dvla.fuelType;

  const top3Checks: string[] =
    clean === 'YN67KXF'
      ? [
          'Verify Litchfield invoice for the 4-pin S55 crank hub capture plate and inspect chargecooler core for coolant weeping.',
          'Check nearside rear 285/30 R20 Michelin PS4S inner shoulder wear flagged at the Oct 2026 MOT and confirm Ohlins damper seals.',
          'Confirm DCT sump pan dryness and differential bush integrity following Donington Park track sessions.',
        ]
      : clean === 'BD15VTR'
        ? [
            'Investigate the 22,810-mile odometer rollback between May 2024 (84,210 mi) and May 2025 (61,400 mi) via VCDS gearbox ECU mileage.',
            'Inspect offside front chassis leg, radiator slam panel, and airbag module following the Jan 2025 Copart Category S impact.',
            'Scan the EA888 engine MIL fault code and check Haldex Gen 5 pump operation plus worn nearside front suspension arm bush.',
          ]
        : clean === 'GX19PWO'
          ? [
              'Inspect rear subframe, leaf-spring hangers, and chassis crossmembers thoroughly for structural rust flagged across 3 consecutive MOTs.',
              'Check 3.2 TDCi variable-vane oil pump pressure history and EGR cooler leaks common near 100,000 miles.',
              'Test 6-speed auto torque converter lockup smoothness and 4WD transfer box engagement before taxing off SORN.',
            ]
          : [
              `Check cold-start timing chain/belt noise and service receipts for this ${bundle.dvla.yearOfManufacture} ${make} ${model} (${fuel}).`,
              'Inspect front brake pads and discs flagged on the latest MOT advisory alongside caliper slide-pin seizure.',
              'Verify full V5C keeper history and check suspension bushes and underside mounts for age-related play.',
            ];

  const premiumFullGuide: PremiumFullBuyingGuide | null = includeFullGuide
    ? {
        verdict_headline: `Solid ${bundle.dvla.yearOfManufacture} ${make} ${model} candidate — verify high-cost powertrain and MOT items before committing.`,
        mileage_and_service_status: `Recorded odometer at ${(bundle.dvsa.motTests[0]?.odometerValue ?? 45000).toLocaleString()} miles places this ${bundle.dvla.engineCapacity ?? ''}cc ${fuel.toLowerCase()} right in a key UK major-service window.`,
        mot_pattern_analysis: `Reviewed ${bundle.dvsa.motTests.length} DVSA MOT tests — inspect any repeated suspension, brake, or underside advisories carefully on a ramp.`,
        known_model_faults:
          clean === 'YN67KXF'
            ? [
                {
                  component: 'S55 Crank Hub / Timing Drive',
                  symptom_to_check:
                    'Spinning crank hub can cause valve timing loss under hard shifts — verify invoice for preventative 4-pin capture plate or single-piece hub.',
                  severity: 'High',
                  est_uk_repair_cost_gbp: '£1,800 – £2,600',
                },
                {
                  component: 'Chargecooler Core & Rear Subframe Bushes',
                  symptom_to_check:
                    'Coolant weeping from top-mount chargecooler core and rear-axle clunking under load.',
                  severity: 'Medium',
                  est_uk_repair_cost_gbp: '£480 – £920',
                },
              ]
            : [
                {
                  component: 'Timing / Valvetrain Assembly',
                  symptom_to_check:
                    'Metallic rattle on first 3 seconds of cold start or oil pressure warning.',
                  severity: 'High',
                  est_uk_repair_cost_gbp: '£950 – £1,800',
                },
                {
                  component: 'Suspension Bushes & Subframe Mounts',
                  symptom_to_check: 'Clunking over speed bumps and uneven inner tyre shoulder wear.',
                  severity: 'Medium',
                  est_uk_repair_cost_gbp: '£320 – £680',
                },
              ],
        physical_inspection_checklist: {
          cold_start_and_engine: [
            'Insist on a stone-cold start and listen for top-end rattle or misfire.',
            'Check coolant expansion tank for oil film and inspect cam cover gasket edges.',
          ],
          test_drive_and_gearbox: [
            'Verify clean upshifts and downshifts under light and moderate throttle.',
            'Check straight-line braking stability with zero steering wheel judder.',
          ],
          bodywork_and_underside: [
            'Inspect rear subframe mounts, sill seams, and jacking points for flaking corrosion.',
            'Check panel gap uniformity and paint depth across front wings and bonnet.',
          ],
          paperwork_and_electronics: [
            'Match V5C VIN against windscreen and chassis stamp, verifying last V5C issue date.',
            'Run a full OBD module scan for pending codes or recent DTC resets.',
          ],
        },
        negotiation_leverage: [
          'Deduct £400–£750 if upcoming major service or timing interval lacks stamped UK specialist invoices.',
          'Use recorded MOT advisories to negotiate immediate tyre/brake/bush replacement costs off the screen price.',
        ],
      }
    : null;

  const adverts: OsintAdvert[] = [];
  const sightings: OsintSighting[] = [];

  for (const mention of bundle.mentions) {
    const matchedPhoto = bundle.photos.find(
      (p) => p.sourceUrl === mention.url || p.domain === mention.domain,
    );
    const priceMatch = `${mention.title} ${mention.snippet}`.match(/£[\d,]+/);
    const milesMatch = `${mention.title} ${mention.snippet}`.match(/\b[\d,]+k?\s?(?:miles|mi)\b/i);

    if (
      mention.category === 'For Sale Listing' ||
      mention.category === 'Salvage Auction' ||
      mention.category === 'Retail / Enthusiast Auction' ||
      mention.category === 'Salvage / Auction'
    ) {
      const isSalvage =
        mention.category === 'Salvage Auction' ||
        /copart|synetiq|iaai|salvage|cat\s?[scdn]\b/i.test(
          `${mention.domain} ${mention.title} ${mention.snippet}`,
        );
      const isEnthusiastAuction =
        !isSalvage &&
        (mention.category === 'Retail / Enthusiast Auction' ||
          /collectingcars|carandclassic|bonhams|rmsothebys|historics|mathewsons|manorparkclassics/i.test(
            mention.domain,
          ));
      const isSold = /sold|ended|hammer\s+price/i.test(`${mention.title} ${mention.snippet}`);
      adverts.push({
        id: mention.id,
        title: mention.title,
        platform: detectMockPlatform(mention.domain),
        url: mention.url,
        price: priceMatch?.[0],
        mileage: milesMatch?.[0],
        status: isSalvage
          ? 'Salvage Auction'
          : isEnthusiastAuction
            ? 'Enthusiast / Retail Auction'
            : isSold
              ? 'Historical / Sold'
              : 'For Sale',
        snippet: mention.snippet,
        publishedDate: mention.publishedDate,
        imageUrl: matchedPhoto?.imageUrl,
        thumbnailUrl: matchedPhoto?.thumbnailUrl,
        relevanceScore: mention.relevanceScore,
        sourceNote: mention.sourceNote,
      });
    } else {
      sightings.push({
        id: mention.id,
        title: mention.title,
        sourceDomain: mention.domain,
        url: mention.url,
        date: mention.publishedDate,
        snippet: mention.snippet,
        category: mention.category,
        imageUrl: matchedPhoto?.imageUrl,
        thumbnailUrl: matchedPhoto?.thumbnailUrl,
        relevanceScore: mention.relevanceScore,
        sourceNote: mention.sourceNote,
      });
    }
  }

  return {
    vrm: formatUkVrm(clean),
    normalisedVrm: clean,
    executiveSummary: bundle.executiveSummary,
    top_3_checks: top3Checks,
    premium_full_guide: premiumFullGuide,
    adverts,
    sightings,
    mentions: bundle.mentions,
    photos: bundle.photos,
    rawCounts: {
      organicConsidered: bundle.mentions.length + 11,
      organicRetained: adverts.length + sightings.length,
      advertsFound: adverts.length,
      sightingsFound: sightings.length,
      imagesFound: bundle.photos.length,
    },
    errors: [],
    fetchedAt: new Date().toISOString(),
  };
}

export function getMockExtractedPlatesFromImage(fileName?: string): ExtractedPlate[] {
  // If the filename itself embeds a UK VRM (e.g. "ab12cde.jpg"), extract it alongside demo vehicles
  if (fileName) {
    const stem = fileName.replace(/\.[^.]+$/, '');
    const match = stem.toUpperCase().match(/[A-Z]{2}\d{2}\s?[A-Z]{3}/);
    if (match?.[0]) {
      const clean = normaliseVrm(match[0]);
      if (!DEMO_EXTRACTED_PLATES.some((p) => p.normalised === clean)) {
        return [
          {
            rawText: match[0],
            normalised: clean,
            formatted: formatUkVrm(clean),
            confidence: 0.96,
            vehicleHint: `Detected in uploaded photo (${fileName})`,
            ambiguousChars: hasAmbiguousPlateChars(clean),
          },
          ...DEMO_EXTRACTED_PLATES.slice(0, 2),
        ];
      }
    }
  }
  return DEMO_EXTRACTED_PLATES;
}
