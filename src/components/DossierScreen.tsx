import { lazy, Suspense, useEffect, useMemo, useState, type FC } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Gauge,
  Gavel,
  Globe,
  Image as ImageIcon,
  Loader2,
  Lock,
  MapPin,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ApiMode,
  DossierTab,
  MotDefectType,
  OsintAdvert,
  OsintAdvertStatus,
  OsintCategory,
  OsintPhotoResult,
  OsintSighting,
  PhotoOcrStatus,
  SalvageRecord,
  ScanBatchItem,
} from '../types/plateIntel';
import { formatUkVrm, splitSnippetByVrm } from '../lib/vrm';
import { buildDossierJson, buildDossierMarkdown } from '../lib/storage';
import { exportTextDocument } from '../lib/mediaInput';
import { computeVehicleInsights } from '../lib/vehicleInsights';
import { computeUnifiedVerdict } from '../lib/vehicleVerdict';
import { UkPlateBadge } from './UkPlateBadge';
import { MileageChart } from './MileageChart';
import { BuyingGuideSection } from './BuyingGuideSection';
import { ProvenanceCard } from './ProvenanceCard';
import { ValuationOfferCard } from './ValuationOfferCard';
import { buildVehicleTimelineEvents, VehicleTimeline } from './VehicleTimeline';

const LazyViewingCopilotCard = lazy(() =>
  import('./ViewingCopilotCard').then((m) => ({ default: m.ViewingCopilotCard })),
);

interface DossierScreenProps {
  item: ScanBatchItem | null;
  activeTab: DossierTab;
  apiMode: ApiMode;
  canAccessBuyerPass: boolean;
  canAccessTradePro: boolean;
  isVehicleUnlocked: boolean;
  onOpenPaywall: () => void;
  onRunPaidCheck: (itemId: string) => void;
  onRevalueMileage: (itemId: string, actualMileage: number) => void;
  isWatchlisted: boolean;
  onToggleWatchlist: (item: ScanBatchItem) => void;
  onSelectTab: (tab: DossierTab) => void;
  onBackToCapture: () => void;
  onRetryVehicle: (itemId: string) => void;
  onRetryOsint: (itemId: string) => void;
  onRetrySalvage: (itemId: string) => void;
  onRetryProvenance: (itemId: string) => void;
  onRequestFullGuide: (itemId: string) => void;
}

type SightingFilter = 'All' | 'Forums' | 'Spotted / Social' | 'News & Other';

const ADVERT_STATUS_STYLES: Record<OsintAdvertStatus, string> = {
  'For Sale': 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  'Historical / Sold': 'bg-slate-100 text-slate-700 ring-1 ring-slate-200',
  'Enthusiast / Retail Auction': 'bg-sky-50 text-sky-800 ring-1 ring-sky-200',
  'Salvage Auction': 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
  'Salvage / Auction': 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
};

const FallbackImage: FC<{
  imageUrl?: string;
  thumbnailUrl?: string;
  alt: string;
  className?: string;
}> = ({ imageUrl, thumbnailUrl, alt, className = '' }) => {
  const initialSrc = imageUrl || thumbnailUrl || '';
  const [src, setSrc] = useState(initialSrc);
  const [failed, setFailed] = useState(!initialSrc);

  useEffect(() => {
    const next = imageUrl || thumbnailUrl || '';
    setSrc(next);
    setFailed(!next);
  }, [imageUrl, thumbnailUrl]);

  if (failed || !src) return null;

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        if (thumbnailUrl && src !== thumbnailUrl) {
          setSrc(thumbnailUrl);
        } else {
          setFailed(true);
        }
      }}
      className={className}
    />
  );
};

interface SalvageGalleryPhoto {
  key: string;
  url: string;
  recordId: number | string;
  lotDesc: string | null;
  lotDate: string | null;
  location: string | null;
  mileage: number | null;
  primaryDamage: string | null;
  secondaryDamage: string | null;
}

const SalvageStripThumb: FC<{
  url: string;
  alt: string;
}> = ({ url, alt }) => {
  const [hidden, setHidden] = useState(false);

  if (hidden || !url) return null;

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="group relative block h-24 w-36 shrink-0 overflow-hidden rounded-xl border border-rose-200/80 bg-rose-100/40"
    >
      <img
        src={url}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setHidden(true)}
        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
      />
      <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-0.5 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
        <ExternalLink className="h-2.5 w-2.5" />
      </span>
    </a>
  );
};

const SalvagePhotoTile: FC<{
  photo: SalvageGalleryPhoto;
}> = ({ photo }) => {
  const [hidden, setHidden] = useState(false);

  if (hidden || !photo.url) return null;

  return (
    <div className="cv-card flex flex-col justify-between overflow-hidden rounded-2xl border-rose-200/80">
      <div>
        <a
          href={photo.url}
          target="_blank"
          rel="noopener noreferrer"
          className="relative block w-full overflow-hidden bg-rose-50"
        >
          <img
            src={photo.url}
            alt={photo.lotDesc || `Salvage auction lot ${photo.recordId}`}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setHidden(true)}
            className="aspect-[16/10] w-full object-cover transition-transform duration-300 hover:scale-[1.02]"
          />
          <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-xs">
            <Gavel className="h-3 w-3" />
            Salvage Auction
          </span>
        </a>

        <div className="space-y-1.5 p-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {photo.primaryDamage && (
              <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 ring-1 ring-rose-200">
                {photo.primaryDamage}
              </span>
            )}
            {photo.secondaryDamage && (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">
                {photo.secondaryDamage}
              </span>
            )}
          </div>
          <p className="line-clamp-2 text-xs font-bold text-slate-900">
            {photo.lotDesc || `Salvage Lot #${photo.recordId}`}
          </p>
          <p className="text-[11px] text-slate-500">
            {[
              photo.lotDate,
              photo.location,
              typeof photo.mileage === 'number' ? `${photo.mileage.toLocaleString()} mi` : null,
            ]
              .filter(Boolean)
              .join(' · ') || 'UK Salvage Auction Record'}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-rose-50/40 px-3.5 py-2.5">
        <span className="truncate text-[11px] font-medium text-rose-700">
          SalvageGuide · Lot #{photo.recordId}
        </span>
        <a
          href={photo.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl bg-rose-600 px-3 text-xs font-bold text-white transition-colors hover:bg-rose-700"
        >
          <span>View Full</span>
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </div>
  );
};

function getPhotoPlatformLabel(domain: string, sourceUrl: string): string {
  const hay = `${domain} ${sourceUrl}`.toLowerCase();
  if (hay.includes('facebook.com') || hay.includes('fb.watch')) return 'Facebook';
  if (hay.includes('instagram.com')) return 'Instagram';
  if (hay.includes('youtube.com') || hay.includes('youtu.be')) return 'YouTube';
  if (hay.includes('autotrader.co.uk')) return 'Auto Trader';
  if (hay.includes('carandclassic.com')) return 'Car & Classic';
  if (hay.includes('pistonheads.com')) return 'PistonHeads';
  if (hay.includes('manorparkclassics.com')) return 'Manor Park Classics';
  if (hay.includes('theclassicvaluer.com')) return 'The Classic Valuer';
  if (hay.includes('classic.com')) return 'CLASSIC.COM';
  if (hay.includes('whatcar.com')) return 'What Car?';
  if (hay.includes('collectingcars.com')) return 'Collecting Cars';
  if (hay.includes('ebay.co.uk')) return 'eBay Motors';
  if (hay.includes('gumtree.com')) return 'Gumtree';
  if (hay.includes('copart.co.uk')) return 'Copart UK';
  if (hay.includes('synetiq.co.uk')) return 'Synetiq';
  if (hay.includes('platesmania.com')) return 'PlatesMania';
  if (hay.includes('flickr.com')) return 'Flickr';
  if (hay.includes('reddit.com')) return 'Reddit';
  return 'Web';
}

const PhotoOcrBadge: FC<{
  status: PhotoOcrStatus;
  detectedPlates: string[];
  confidence: number;
  compact?: boolean;
}> = ({ status, detectedPlates, confidence, compact = false }) => {
  const pct = Math.round(confidence * 100);
  const leadPlate = detectedPlates[0] ? formatUkVrm(detectedPlates[0]) : null;

  if (status === 'exact_plate_match') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
        <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" />
        <span>
          {compact ? 'Plate Verified' : 'Plate Verified in Photo'}
          {leadPlate ? ` · ${leadPlate}` : ''}
          {pct > 0 ? ` · ${pct}%` : ''}
        </span>
      </span>
    );
  }

  if (status === 'partial_plate_match') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">
        <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600" />
        <span>
          Partial Plate{leadPlate ? ` · ${leadPlate}` : ''}
          {pct > 0 ? ` · ${pct}%` : ''}
        </span>
      </span>
    );
  }

  if (status === 'vehicle_visual_match') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 ring-1 ring-blue-200">
        <Sparkles className="h-3 w-3 shrink-0 text-blue-600" />
        <span>Visual Match{pct > 0 ? ` · ${pct}%` : ''}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
      Unverified
    </span>
  );
};

function matchesSightingFilter(category: OsintCategory, filter: SightingFilter): boolean {
  if (filter === 'All') return true;
  if (filter === 'Forums') return category === 'Forum Mention';
  if (filter === 'Spotted / Social') return category === 'Spotted / Social';
  return (
    category === 'News / Registry' ||
    category === 'Salvage Auction' ||
    category === 'Retail / Enthusiast Auction' ||
    category === 'Salvage / Auction' ||
    category === 'For Sale Listing'
  );
}

const DEFECT_BADGE_STYLES: Record<MotDefectType, string> = {
  DANGEROUS: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
  MAJOR: 'bg-orange-50 text-orange-700 ring-1 ring-orange-200',
  MINOR: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  ADVISORY: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200',
  PRS: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  'USER ENTERED': 'bg-slate-100 text-slate-700 ring-1 ring-slate-200',
};

const CATEGORY_BADGE_STYLES: Record<OsintCategory, string> = {
  'Salvage Auction': 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
  'Retail / Enthusiast Auction': 'bg-sky-50 text-sky-800 ring-1 ring-sky-200',
  'Salvage / Auction': 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
  'Forum Mention': 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200',
  'For Sale Listing': 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  'Spotted / Social': 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  'News / Registry': 'bg-blue-50 text-blue-700 ring-1 ring-blue-200',
};

export const DossierScreen: FC<DossierScreenProps> = ({
  item,
  activeTab,
  apiMode,
  canAccessBuyerPass,
  canAccessTradePro,
  isVehicleUnlocked,
  onOpenPaywall,
  onRunPaidCheck,
  onRevalueMileage,
  isWatchlisted,
  onToggleWatchlist,
  onSelectTab,
  onBackToCapture,
  onRetryVehicle,
  onRetryOsint,
  onRetrySalvage,
  onRetryProvenance,
  onRequestFullGuide,
}) => {
  const [sightingFilter, setSightingFilter] = useState<SightingFilter>('All');
  const [expandedTests, setExpandedTests] = useState<Record<string, boolean>>({});
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const photos = item?.osintData?.photos ?? [];

  const salvageRecords = useMemo<SalvageRecord[]>(
    () => item?.salvageData?.records ?? [],
    [item?.salvageData],
  );

  const salvagePhotos = useMemo<SalvageGalleryPhoto[]>(() => {
    const seen = new Set<string>();
    const list: SalvageGalleryPhoto[] = [];
    for (const rec of salvageRecords) {
      for (const url of rec.externalImageUrls ?? []) {
        const trimmed = url.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        list.push({
          key: `${rec.recordId}-${list.length}`,
          url: trimmed,
          recordId: rec.recordId,
          lotDesc: rec.lotDesc,
          lotDate: rec.lotDate,
          location: rec.location,
          mileage: rec.mileage,
          primaryDamage: rec.primaryDamage,
          secondaryDamage: rec.secondaryDamage,
        });
      }
    }
    return list;
  }, [salvageRecords]);

  // Derive adverts & sightings (with automatic fallback for older saved history entries)
  const adverts = useMemo<OsintAdvert[]>(() => {
    const osint = item?.osintData;
    if (!osint) return [];
    if (Array.isArray(osint.adverts)) return osint.adverts;
    return (osint.mentions ?? [])
      .filter(
        (m) =>
          m.category === 'For Sale Listing' ||
          m.category === 'Salvage Auction' ||
          m.category === 'Retail / Enthusiast Auction' ||
          m.category === 'Salvage / Auction',
      )
      .map((m) => ({
        id: m.id,
        title: m.title,
        platform: m.domain,
        url: m.url,
        status:
          m.category === 'Salvage Auction' || m.category === 'Salvage / Auction'
            ? 'Salvage Auction'
            : m.category === 'Retail / Enthusiast Auction'
              ? 'Enthusiast / Retail Auction'
              : 'For Sale',
        snippet: m.snippet,
        publishedDate: m.publishedDate,
        imageUrl: m.imageUrl,
        thumbnailUrl: m.thumbnailUrl,
        relevanceScore: m.relevanceScore,
        sourceNote: m.sourceNote,
      }));
  }, [item?.osintData]);

  const sightings = useMemo<OsintSighting[]>(() => {
    const osint = item?.osintData;
    if (!osint) return [];
    if (Array.isArray(osint.sightings)) return osint.sightings;
    return (osint.mentions ?? [])
      .filter(
        (m) =>
          m.category !== 'For Sale Listing' &&
          m.category !== 'Salvage Auction' &&
          m.category !== 'Retail / Enthusiast Auction' &&
          m.category !== 'Salvage / Auction',
      )
      .map((m) => ({
        id: m.id,
        title: m.title,
        sourceDomain: m.domain,
        url: m.url,
        date: m.publishedDate,
        snippet: m.snippet,
        category: m.category,
        imageUrl: m.imageUrl,
        thumbnailUrl: m.thumbnailUrl,
        relevanceScore: m.relevanceScore,
        sourceNote: m.sourceNote,
      }));
  }, [item?.osintData]);

  const totalWebHits = adverts.length + sightings.length;

  useEffect(() => {
    if (lightboxIndex === null) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIndex(null);
      if (e.key === 'ArrowRight') {
        setLightboxIndex((prev) =>
          prev === null || photos.length === 0 ? null : (prev + 1) % photos.length,
        );
      }
      if (e.key === 'ArrowLeft') {
        setLightboxIndex((prev) =>
          prev === null || photos.length === 0
            ? null
            : (prev - 1 + photos.length) % photos.length,
        );
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [lightboxIndex, photos.length]);

  const filteredSightings = useMemo(
    () => sightings.filter((s) => matchesSightingFilter(s.category, sightingFilter)),
    [sightings, sightingFilter],
  );

  if (!item) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 text-center">
        <div className="cv-card rounded-3xl p-8">
          <p className="text-base font-bold text-slate-900">No report selected</p>
          <p className="mt-1 text-sm text-slate-500">
            Scan a vehicle or enter a registration to view its full history report.
          </p>
          <button
            type="button"
            onClick={onBackToCapture}
            className="mt-4 inline-flex h-11 items-center rounded-2xl bg-blue-600 px-5 text-sm font-bold text-white hover:bg-blue-700"
          >
            Go to Scan
          </button>
        </div>
      </div>
    );
  }

  const dvla = item.vehicleData?.dvla ?? null;
  const dvsa = item.vehicleData?.dvsa ?? null;
  const redFlags = item.vehicleData?.redFlags ?? [];
  const verdict = computeUnifiedVerdict(item);
  const plateTransferCount = item.provenanceData?.provenance?.plateTransfersCount ?? 0;
  const latestPlateTransferDate =
    item.provenanceData?.provenance?.plateTransfers[0]?.transferDate ?? null;
  const motTests = dvsa?.motTests ?? [];
  const top3Checks =
    (item.osintData?.top_3_checks?.length ? item.osintData.top_3_checks : item.quickTop3Checks) ??
    [];
  const fullGuide = item.osintData?.premium_full_guide ?? null;

  const latestOdometer = motTests.find((t) => typeof t.odometerValue === 'number');
  const latestPassTest = motTests.find((t) => t.testResult === 'PASSED' && t.expiryDate);
  const derivedMotExpiry = dvla?.motExpiryDate ?? latestPassTest?.expiryDate;
  const derivedMotStatus =
    dvla?.motStatus ??
    (derivedMotExpiry
      ? new Date(derivedMotExpiry).getTime() >= Date.now()
        ? 'Valid'
        : 'Not valid'
      : undefined);
  const displayYear =
    dvla?.yearOfManufacture ??
    (dvsa?.firstUsedDate ? Number.parseInt(dvsa.firstUsedDate.slice(0, 4), 10) || undefined : undefined);
  const displayMake = dvla?.make ?? dvsa?.make;
  const displayColour = dvla?.colour ?? dvsa?.primaryColour;
  const displayFuel = dvla?.fuelType ?? dvsa?.fuelType;

  const isTaxed = dvla?.taxStatus.toLowerCase() === 'taxed';
  const isMotValid = derivedMotStatus?.toLowerCase() === 'valid';
  const insights = computeVehicleInsights(dvla, dvsa);

  const handleExport = async (format: 'md' | 'json') => {
    const payload = {
      vrm: item.candidate.formatted,
      normalisedVrm: item.candidate.normalised,
      scannedAt: item.completedAt ?? item.startedAt,
      vehicleData: item.vehicleData,
      osintData: item.osintData,
    };
    if (format === 'md') {
      await exportTextDocument({
        fileName: `car-ai-${item.candidate.normalised.toLowerCase()}.md`,
        content: buildDossierMarkdown(payload),
        mimeType: 'text/markdown;charset=utf-8',
        title: `Car AI Report — ${item.candidate.formatted}`,
      });
    } else {
      await exportTextDocument({
        fileName: `car-ai-${item.candidate.normalised.toLowerCase()}.json`,
        content: buildDossierJson(payload),
        mimeType: 'application/json;charset=utf-8',
        title: `Car AI Report JSON — ${item.candidate.formatted}`,
      });
    }
  };

  const toggleAllTests = (expand: boolean) => {
    const next: Record<string, boolean> = {};
    motTests.forEach((t, idx) => {
      next[t.motTestNumber ?? String(idx)] = expand;
    });
    setExpandedTests(next);
  };

  const activePhoto: OsintPhotoResult | null =
    lightboxIndex !== null ? photos[lightboxIndex] ?? null : null;

  const totalPhotosCount = photos.length + salvagePhotos.length;
  const timelineCount = useMemo(
    () => (item ? buildVehicleTimelineEvents(item).length : 0),
    [item],
  );

  const tabs: Array<{
    id: DossierTab;
    label: string;
    icon: typeof ShieldCheck;
    count?: number;
  }> = [
    { id: 'summary', label: 'Overview', icon: ShieldCheck, count: redFlags.length || undefined },
    { id: 'timeline', label: 'Timeline', icon: Clock, count: timelineCount || undefined },
    { id: 'copilot', label: 'Co-Pilot', icon: ClipboardCheck },
    { id: 'mot', label: 'MOT', icon: Wrench, count: motTests.length || undefined },
    { id: 'osint', label: 'Web', icon: Globe, count: totalWebHits || undefined },
    { id: 'photos', label: 'Photos', icon: ImageIcon, count: totalPhotosCount || undefined },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-5">
      {/* Demo Data Watermark Banner (#27) */}
      {apiMode === 'mock' && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-bold text-indigo-900"
        >
          <span>SAMPLE DEMO DATA — Preview fixture only (not a live vehicle record)</span>
          <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] text-white">DEMO</span>
        </div>
      )}

      {/* Cherished Plate Transfer Identity Warning (#9) */}
      {plateTransferCount > 0 && !item.provenanceData?.sandboxMode && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <strong>Registration Plate Transfer Recorded ({plateTransferCount}):</strong> Historical
            web adverts, photos, or sightings dated before{' '}
            <span className="font-mono font-bold">{latestPlateTransferDate ?? 'the transfer date'}</span>{' '}
            may belong to a different vehicle that previously wore {item.candidate.formatted}.
          </div>
        </div>
      )}

      {/* Executive Report Header Card */}
      <section className="cv-card overflow-hidden rounded-3xl">
        <div className="p-5">
          <div className="flex items-start justify-between gap-3">
            <UkPlateBadge vrm={item.candidate.formatted} variant="rear" size="md" />
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => (canAccessTradePro ? onToggleWatchlist(item) : onOpenPaywall())}
                title={
                  !canAccessTradePro
                    ? 'Trade Watchlist (Trade Pro)'
                    : isWatchlisted
                      ? 'Remove from Trade Watchlist'
                      : 'Save to Trade Watchlist'
                }
                className={`inline-flex h-9 items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition-colors ${
                  isWatchlisted
                    ? 'border-amber-200 bg-amber-50 text-amber-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Star className={`h-3.5 w-3.5 ${isWatchlisted ? 'fill-current' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!canAccessBuyerPass) {
                    onOpenPaywall();
                    return;
                  }
                  void import('../lib/pdfReport').then((m) => m.exportBrandedPdfReport(item));
                }}
                title={
                  canAccessBuyerPass
                    ? 'Download Branded Multi-Page PDF Report'
                    : 'Unlock Buyer Pass or Trade Pro to download Branded PDF'
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-2.5 text-xs font-bold text-white shadow-2xs hover:bg-blue-700"
              >
                {canAccessBuyerPass ? (
                  <Printer className="h-3.5 w-3.5" />
                ) : (
                  <Lock className="h-3.5 w-3.5" />
                )}
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('md')}
                title="Export Markdown report"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                <FileText className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">MD</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('json')}
                title="Export JSON report"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">JSON</span>
              </button>
            </div>
          </div>

          <h1 className="mt-3.5 text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">
            {displayMake
              ? `${displayYear ? `${displayYear} ` : ''}${displayMake} ${dvsa?.model ?? ''}`.trim()
              : item.stages.vehicle === 'running'
                ? 'Fetching official UK records…'
                : 'Vehicle record unavailable'}
          </h1>

          <p className="mt-1 text-xs font-medium text-slate-500 sm:text-sm">
            {[
              displayColour,
              displayFuel,
              dvla?.engineCapacity ? `${dvla.engineCapacity.toLocaleString()} cc` : null,
              dvla?.euroStatus,
            ]
              .filter(Boolean)
              .join(' · ') || 'Official vehicle details'}
          </p>

          {/* 4-Tile CarVertical KPI Grid */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-2xl border border-slate-100 bg-slate-50/90 p-3">
              <div className="text-[11px] font-medium text-slate-500">Road Tax</div>
              <div
                className={`mt-1 text-sm font-bold ${
                  isTaxed
                    ? 'text-emerald-700'
                    : dvla?.taxStatus === 'SORN'
                      ? 'text-amber-700'
                      : 'text-rose-600'
                }`}
              >
                {dvla?.taxStatus ?? '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {insights.taxDaysRemaining !== null
                  ? insights.taxDaysRemaining >= 0
                    ? `${insights.taxDaysRemaining}d left (${dvla?.taxDueDate})`
                    : `Overdue ${Math.abs(insights.taxDaysRemaining)}d`
                  : dvla?.taxDueDate
                    ? `Due ${dvla.taxDueDate}`
                    : 'No due date'}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-100 bg-slate-50/90 p-3">
              <div className="text-[11px] font-medium text-slate-500">MOT Status</div>
              <div
                className={`mt-1 text-sm font-bold ${
                  derivedMotStatus
                    ? isMotValid
                      ? 'text-emerald-700'
                      : 'text-rose-600'
                    : 'text-slate-400'
                }`}
              >
                {derivedMotStatus ?? '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {insights.motDaysRemaining !== null
                  ? insights.motDaysRemaining >= 0
                    ? `${insights.motDaysRemaining}d left (${derivedMotExpiry})`
                    : `Expired ${Math.abs(insights.motDaysRemaining)}d ago`
                  : derivedMotExpiry
                    ? `Exp ${derivedMotExpiry}`
                    : '—'}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-100 bg-slate-50/90 p-3">
              <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                <Gauge className="h-3 w-3" />
                Latest Miles
              </div>
              <div className="mt-1 text-sm font-bold text-slate-900">
                {latestOdometer?.odometerValue !== undefined
                  ? `${latestOdometer.odometerValue.toLocaleString()} ${latestOdometer.odometerUnit ?? 'mi'}`
                  : '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {insights.avgAnnualMiles !== null
                  ? `~${insights.avgAnnualMiles.toLocaleString()} mi/yr (${insights.mileageRating})`
                  : latestOdometer
                    ? latestOdometer.completedDate.slice(0, 10)
                    : 'No MOT yet'}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-100 bg-slate-50/90 p-3">
              <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                <Calendar className="h-3 w-3" />
                Last V5C
              </div>
              <div className="mt-1 text-sm font-bold text-slate-900">
                {dvla?.dateOfLastV5CIssued ?? '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {insights.keeperDurationLabel
                  ? `Held ${insights.keeperDurationLabel}`
                  : dvla?.markedForExport
                    ? 'Marked Export'
                    : 'UK Registered'}
              </div>
            </div>
          </div>
        </div>

        {/* Unified Verdict Footer Strip (#11, #14) */}
        {(item.stages.vehicle !== 'running' || verdict.level === 'critical') && (
          <div
            className={`flex flex-col gap-0.5 border-t px-5 py-3 text-xs ${
              verdict.level === 'critical'
                ? 'border-rose-100 bg-rose-50 text-rose-900'
                : verdict.level === 'warning' || verdict.level === 'incomplete'
                  ? 'border-amber-100 bg-amber-50 text-amber-950'
                  : 'border-emerald-100 bg-emerald-50 text-emerald-900'
            }`}
          >
            <div className="flex items-center gap-2 font-bold">
              {verdict.level === 'critical' ? (
                <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600" />
              ) : verdict.level === 'warning' || verdict.level === 'incomplete' ? (
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              ) : (
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
              )}
              <span>{verdict.headline}</span>
            </div>
            <p className="pl-6 text-[11px] opacity-80">{verdict.subDetail}</p>
          </div>
        )}
      </section>

      {/* Non-blocking Partial Degradation Notice (Phase 3) */}
      {item.errors.length > 0 && (
        <section
          role="status"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                <span>Some data sources could not load</span>
              </div>
              <ul className="space-y-0.5 text-amber-800">
                {item.errors.map((err, idx) => (
                  <li key={`${err.source}-${idx}`}>
                    <span className="font-bold uppercase">{err.source}:</span> {err.message}
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              {item.errors.some((e) => e.source === 'dvla' || e.source === 'dvsa') && (
                <button
                  type="button"
                  disabled={item.stages.vehicle === 'running'}
                  onClick={() => onRetryVehicle(item.id)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-3 font-semibold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100/50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${item.stages.vehicle === 'running' ? 'animate-spin' : ''}`}
                  />
                  Retry DVLA/MOT
                </button>
              )}
              {item.errors.some((e) => e.source === 'osint') && (
                <button
                  type="button"
                  disabled={item.stages.osint === 'running'}
                  onClick={() => onRetryOsint(item.id)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-3 font-semibold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100/50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${item.stages.osint === 'running' ? 'animate-spin' : ''}`}
                  />
                  Retry Web Intel
                </button>
              )}
              {item.errors.some((e) => e.source === 'salvage') && (
                <button
                  type="button"
                  disabled={item.stages.salvage === 'running'}
                  onClick={() => onRetrySalvage(item.id)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-3 font-semibold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100/50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${item.stages.salvage === 'running' ? 'animate-spin' : ''}`}
                  />
                  Retry Salvage
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Clean Segmented Pill Tabs */}
      <div
        role="tablist"
        aria-label="Report sections"
        className="grid grid-cols-6 gap-1 rounded-2xl border border-slate-200/80 bg-white p-1 shadow-xs"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-2 text-[11px] font-semibold transition-all sm:flex-row sm:gap-1.5 sm:text-xs ${
                isActive
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
              {tab.count !== undefined && (
                <span
                  className={`hidden rounded-full px-1.5 text-[10px] font-bold sm:inline ${
                    isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Overview & Red Flags */}
      {activeTab === 'summary' && (
        <div className="space-y-4">
          {/* 1 & 2. "3 Main Things to Look For" + Locked/Unlocked Full Buying Guide near top of report */}
          <BuyingGuideSection
            top3Checks={top3Checks}
            fullGuide={fullGuide}
            guideCached={item.osintData?.guide_cached}
            osintStage={item.stages.osint}
            onUnlockFullGuide={() => onRequestFullGuide(item.id)}
          />

          {/* Official UK Provenance Passport (Experian AutoCheck: Finance, Stolen, Write-Off, Keepers) */}
          <ProvenanceCard
            item={item}
            canAccessPaid={canAccessBuyerPass}
            isVehicleUnlocked={isVehicleUnlocked}
            onUnlock={onOpenPaywall}
            onRunPaidCheck={onRunPaidCheck}
            onRetryProvenance={onRetryProvenance}
          />

          {/* True-Cost Valuation + Max Safe Offer & 1-Tap WhatsApp Negotiator */}
          <ValuationOfferCard
            item={item}
            canAccessPaid={canAccessBuyerPass}
            onUnlock={onOpenPaywall}
            onRetryProvenance={onRetryProvenance}
            onRevalueMileage={onRevalueMileage}
          />

          {/* Compact Chronological Life Story Preview */}
          <VehicleTimeline
            item={item}
            compact
            onOpenFullTimeline={() => onSelectTab('timeline')}
          />

          {/* Risk & Anomaly Findings */}
          <div className="cv-card rounded-2xl p-5">
            <h2 className="mb-3 text-sm font-bold text-slate-900">Risk &amp; Anomaly Checks</h2>

            {item.stages.vehicle === 'running' ? (
              <div className="flex items-center gap-2 text-sm text-blue-600">
                <Loader2 className="h-4 w-4 animate-spin" />
                Checking DVLA &amp; MOT records…
              </div>
            ) : redFlags.length === 0 ? (
              <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                <div>
                  <div className="text-sm font-bold text-emerald-900">All Automated Checks Passed</div>
                  <p className="mt-0.5 text-xs text-emerald-800/80">
                    Consistent mileage progression, valid tax and MOT, no export marker, and no recurring corrosion advisories.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {redFlags.map((flag) => {
                  const isCritical = flag.severity === 'critical';
                  return (
                    <div
                      key={flag.id}
                      className={`rounded-2xl border p-4 ${
                        isCritical
                          ? 'border-rose-200 bg-rose-50/60'
                          : 'border-amber-200 bg-amber-50/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          {isCritical ? (
                            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                          ) : (
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                          )}
                          <div>
                            <h3
                              className={`text-sm font-bold ${
                                isCritical ? 'text-rose-900' : 'text-amber-950'
                              }`}
                            >
                              {flag.title}
                            </h3>
                            <p className="mt-1 text-xs leading-relaxed text-slate-700">
                              {flag.detail}
                            </p>
                          </div>
                        </div>
                        {flag.metric && (
                          <span
                            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              isCritical
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {flag.metric}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Salvage Auction History (SalvageGuide) */}
          <div
            className={`rounded-2xl border p-5 ${
              item.salvageData?.salvageFound
                ? 'border-rose-200 bg-rose-50/70'
                : item.stages.salvage === 'error'
                  ? 'border-amber-200 bg-amber-50/60'
                  : 'cv-card border-slate-200/80'
            }`}
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gavel
                  className={`h-4 w-4 ${
                    item.salvageData?.salvageFound
                      ? 'text-rose-600'
                      : item.stages.salvage === 'error'
                        ? 'text-amber-600'
                        : 'text-blue-600'
                  }`}
                />
                <h2 className="text-sm font-bold text-slate-900">
                  Salvage Auction History (SalvageGuide)
                </h2>
              </div>

              <div className="flex items-center gap-1.5">
                {item.salvageData?.sandboxMode && (
                  <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 ring-1 ring-blue-200">
                    Sandbox Mode
                  </span>
                )}
                {item.salvageData?.cached && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                    Cached
                  </span>
                )}
                {item.salvageData?.salvageFound && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                    <ShieldAlert className="h-3 w-3" />
                    {salvageRecords.length} Salvage Lot{salvageRecords.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>
            </div>

            {!canAccessBuyerPass && !item.salvageData && item.stages.salvage !== 'running' && item.stages.salvage !== 'pending' ? (
              <div className="space-y-3">
                <div
                  aria-hidden="true"
                  className="pointer-events-none select-none rounded-xl border border-rose-200/70 bg-rose-50/40 p-3 blur-[4px] opacity-75"
                >
                  <div className="text-xs font-extrabold text-rose-900">
                    SalvageGuide UK Auction Register — 3,000,000+ Lots
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600">
                    Lot dates, auction location, recorded auction mileage, primary &amp; secondary
                    damage descriptions, and salvage auction photos…
                  </p>
                </div>
                <div className="flex flex-col items-stretch justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/80 p-3.5 sm:flex-row sm:items-center">
                  <div className="text-xs text-slate-700">
                    <strong className="text-slate-900">Catch unrecorded salvage cars</strong> that
                    standard HPI checks miss.
                  </div>
                  <button
                    type="button"
                    onClick={onOpenPaywall}
                    className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white hover:bg-blue-700"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>Unlock Salvage Check</span>
                  </button>
                </div>
              </div>
            ) : item.stages.salvage === 'running' || item.stages.salvage === 'pending' ? (
              <div className="flex items-center gap-2.5 text-sm font-medium text-blue-700">
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                <span>Checking 3M+ UK salvage auction records...</span>
              </div>
            ) : item.stages.salvage === 'error' || item.salvageError ? (
              <div className="space-y-2.5">
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-white/90 p-3 text-xs text-amber-950">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="font-bold">SalvageGuide check failed</div>
                    <p className="break-words font-mono text-[11px] leading-relaxed text-amber-900">
                      {item.salvageError || 'Unable to reach vehicle-salvage Edge Function.'}
                    </p>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => onRetrySalvage(item.id)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-amber-600 px-3 text-xs font-bold text-white hover:bg-amber-700"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Retry Salvage Check</span>
                  </button>
                </div>
              </div>
            ) : item.salvageData?.salvageFound ? (
              <div className="space-y-3">
                <p className="text-xs font-semibold text-rose-800">
                  Historical UK salvage auction listing(s) detected for {item.candidate.formatted}. Inspect structural repairs and insurance write-off category carefully.
                </p>

                {salvageRecords.map((rec, idx) => (
                  <div
                    key={`${rec.recordId}-${idx}`}
                    className="space-y-3 rounded-2xl border border-rose-200 bg-white p-4 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-extrabold text-rose-950">
                          {rec.lotDesc || `Salvage Auction Lot #${rec.recordId}`}
                        </h3>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-slate-600">
                          {rec.lotDate && (
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="h-3.5 w-3.5 text-slate-400" />
                              {rec.lotDate}
                            </span>
                          )}
                          {rec.location && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3.5 w-3.5 text-slate-400" />
                              {rec.location}
                            </span>
                          )}
                          {typeof rec.mileage === 'number' && (
                            <span className="inline-flex items-center gap-1">
                              <Gauge className="h-3.5 w-3.5 text-slate-400" />
                              {rec.mileage.toLocaleString()} miles at auction
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-lg bg-rose-50 px-2 py-0.5 font-mono text-[11px] font-bold text-rose-700 ring-1 ring-rose-200">
                        Lot #{rec.recordId}
                      </span>
                    </div>

                    {/* Primary & Secondary Damage Badges */}
                    {(rec.primaryDamage || rec.secondaryDamage) && (
                      <div className="flex flex-wrap items-center gap-2">
                        {rec.primaryDamage && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-800 ring-1 ring-rose-200">
                            <AlertCircle className="h-3 w-3 shrink-0 text-rose-600" />
                            <span>Primary Damage: {rec.primaryDamage}</span>
                          </span>
                        )}
                        {rec.secondaryDamage && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900 ring-1 ring-amber-200">
                            <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600" />
                            <span>Secondary Damage: {rec.secondaryDamage}</span>
                          </span>
                        )}
                      </div>
                    )}

                    {/* Salvage Auction Photo Strip */}
                    {rec.externalImageUrls.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                            Auction Photos ({rec.externalImageUrls.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => onSelectTab('photos')}
                            className="inline-flex items-center gap-0.5 text-[11px] font-bold text-rose-700 hover:underline"
                          >
                            <span>View in Photos tab</span>
                            <ChevronRight className="h-3 w-3" />
                          </button>
                        </div>
                        <div className="flex gap-2 overflow-x-auto pb-1">
                          {rec.externalImageUrls.map((url, photoIdx) => (
                            <SalvageStripThumb
                              key={`${rec.recordId}-img-${photoIdx}`}
                              url={url}
                              alt={`${rec.lotDesc || 'Salvage auction vehicle'} photo ${photoIdx + 1}`}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : item.salvageData?.sandboxMode && !item.salvageData.salvageFound ? (
              <div className="flex items-start gap-3 rounded-2xl border border-blue-200 bg-blue-50/70 px-4 py-3">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    SalvageGuide is in Sandbox Mode
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                    One Auto API Sandbox only serves mock test data for <span className="font-mono font-bold text-slate-800">AB21 ABC</span> (fictional CAT S blocked for real plates). Switch <span className="font-mono">ONE_AUTO_API_BASE_URL</span> to <span className="font-mono">https://api.oneautoapi.com</span> with a live key to run real UK salvage checks on {item.candidate.formatted}.
                  </p>
                </div>
              </div>
            ) : item.salvageData ? (
              <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/75 px-4 py-3">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                <div>
                  <div className="text-sm font-bold text-emerald-900">
                    No UK Salvage Auction Records Found
                  </div>
                  <p className="mt-0.5 text-xs text-emerald-800/80">
                    Checked against 3M+ historical UK salvage auction lots via SalvageGuide.
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span>Salvage auction check has not run for this saved report yet.</span>
                <button
                  type="button"
                  onClick={() => onRetrySalvage(item.id)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Run Check</span>
                </button>
              </div>
            )}
          </div>

          {/* AI Deep Web Summary */}
          <div className="rounded-2xl border border-blue-200/80 bg-blue-50/60 p-5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-blue-600" />
                <h2 className="text-sm font-bold text-slate-900">AI Web &amp; Salvage Summary</h2>
              </div>
              {item.osintData && totalWebHits > 0 && (
                <button
                  type="button"
                  onClick={() => onSelectTab('osint')}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-bold text-blue-700 ring-1 ring-blue-200 transition-colors hover:bg-blue-600 hover:text-white"
                >
                  <span>
                    {totalWebHits} verified hit{totalWebHits === 1 ? '' : 's'}
                  </span>
                  <ChevronRight className="h-3 w-3" />
                </button>
              )}
            </div>

            {item.stages.osint === 'running' || item.stages.osint === 'pending' ? (
              <div className="flex items-center gap-2 text-sm text-blue-700">
                <Loader2 className="h-4 w-4 animate-spin" />
                Scanning salvage auctions, forums, classifieds &amp; photos…
              </div>
            ) : item.stages.osint === 'error' && !item.osintData ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>Web OSINT unavailable right now. Official DVLA/MOT records above are intact.</span>
                <button
                  type="button"
                  onClick={() => onRetryOsint(item.id)}
                  className="inline-flex h-8 items-center gap-1 rounded-xl bg-blue-600 px-3 font-semibold text-white hover:bg-blue-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {item.osintData?.discoveredVin && (
                <div className="mb-2 inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                  <span className="text-slate-400">VIN / Chassis:</span>
                  <span className="font-mono font-bold text-slate-900 select-all">
                    {item.osintData.discoveredVin}
                  </span>
                </div>
              )}

              <p className="text-sm leading-relaxed text-slate-700">
                  {item.osintData?.executiveSummary ??
                    'No public internet footprint found for this vehicle.'}
                </p>

                {/* Inline clickable previews for Adverts & Sightings — zero hidden links */}
                {(adverts.length > 0 || sightings.length > 0) && (
                  <div className="space-y-2 pt-1">
                    {adverts.slice(0, 2).map((adv) => (
                      <a
                        key={adv.id}
                        href={adv.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-3 rounded-xl border border-blue-200/70 bg-white px-3 py-2.5 text-left transition-colors hover:border-blue-400 hover:bg-blue-50/40"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {(adv.imageUrl || adv.thumbnailUrl) && (
                            <FallbackImage
                              imageUrl={adv.imageUrl}
                              thumbnailUrl={adv.thumbnailUrl}
                              alt={adv.title}
                              className="h-12 w-16 shrink-0 rounded-lg border border-slate-200 object-cover"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  ADVERT_STATUS_STYLES[adv.status]
                                }`}
                              >
                                {adv.platform}
                              </span>
                              {adv.price && (
                                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                  {adv.price}
                                </span>
                              )}
                              {adv.mileage && (
                                <span className="text-[11px] font-medium text-slate-500">
                                  {adv.mileage}
                                </span>
                              )}
                            </div>
                            <div className="mt-1 truncate text-xs font-bold text-slate-900">
                              {adv.title}
                            </div>
                          </div>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-blue-600">
                          Open
                          <ExternalLink className="h-3.5 w-3.5" />
                        </span>
                      </a>
                    ))}

                    {sightings.slice(0, Math.max(1, 3 - Math.min(2, adverts.length))).map((hit) => (
                      <a
                        key={hit.id}
                        href={hit.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-3 rounded-xl border border-blue-200/70 bg-white px-3 py-2.5 text-left transition-colors hover:border-blue-400 hover:bg-blue-50/40"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {(hit.imageUrl || hit.thumbnailUrl) && (
                            <FallbackImage
                              imageUrl={hit.imageUrl}
                              thumbnailUrl={hit.thumbnailUrl}
                              alt={hit.title}
                              className="h-12 w-16 shrink-0 rounded-lg border border-slate-200 object-cover"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  CATEGORY_BADGE_STYLES[hit.category]
                                }`}
                              >
                                {hit.category}
                              </span>
                              <span className="truncate text-[11px] font-semibold text-blue-600">
                                {hit.sourceDomain}
                              </span>
                            </div>
                            <div className="mt-1 truncate text-xs font-bold text-slate-900">
                              {hit.title}
                            </div>
                            {hit.sourceNote && (
                              <div className="mt-0.5 line-clamp-1 text-[11px] font-medium text-amber-800">
                                {hit.sourceNote}
                              </div>
                            )}
                          </div>
                        </div>
                        <ExternalLink className="h-4 w-4 shrink-0 text-blue-600" />
                      </a>
                    ))}
                  </div>
                )}

                {/* Quick tab jump buttons */}
                {(totalWebHits > 0 || photos.length > 0) && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {totalWebHits > 0 && (
                      <button
                        type="button"
                        onClick={() => onSelectTab('osint')}
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-semibold text-blue-700 ring-1 ring-blue-200 hover:bg-blue-600 hover:text-white"
                      >
                        <Globe className="h-3.5 w-3.5" />
                        <span>All Web Intel ({totalWebHits})</span>
                      </button>
                    )}
                    {photos.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onSelectTab('photos')}
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100"
                      >
                        <ImageIcon className="h-3.5 w-3.5 text-blue-600" />
                        <span>Photos ({photos.length})</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* UK Buyer Insights Card (ULEZ, MOT Pass Rate, Annual Mileage, CO2 Band) */}
          <div className="cv-card rounded-2xl p-5">
            <h2 className="mb-3 text-sm font-bold text-slate-900">UK Buyer &amp; Running Insights</h2>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-2xl border border-slate-100 bg-slate-50/90 p-3">
                <div className="text-[11px] font-medium text-slate-500">ULEZ / CAZ</div>
                <div
                  className={`mt-1 text-sm font-bold ${
                    insights.ulezStatus === 'Compliant'
                      ? 'text-emerald-700'
                      : insights.ulezStatus === 'Non-Compliant'
                        ? 'text-rose-600'
                        : 'text-amber-700'
                  }`}
                >
                  {insights.ulezStatus}
                </div>
                <div className="mt-0.5 text-[11px] leading-snug text-slate-500">
                  {insights.ulezDetail}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-100 bg-slate-50/90 p-3">
                <div className="text-[11px] font-medium text-slate-500">MOT Pass Rate</div>
                <div className="mt-1 text-sm font-bold text-slate-900">
                  {insights.motPassRatePct !== null ? `${insights.motPassRatePct}%` : '—'}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {motTests.length > 0
                    ? `${insights.motPassedCount} pass · ${insights.motFailedCount} fail`
                    : 'No tests yet'}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-100 bg-slate-50/90 p-3">
                <div className="text-[11px] font-medium text-slate-500">Est. Mileage Now</div>
                <div className="mt-1 text-sm font-bold text-slate-900">
                  {insights.estimatedCurrentMiles !== null
                    ? `~${insights.estimatedCurrentMiles.toLocaleString()} mi`
                    : '—'}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {insights.avgAnnualMiles !== null
                    ? `${insights.avgAnnualMiles.toLocaleString()} mi/yr avg`
                    : 'Insufficient history'}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-100 bg-slate-50/90 p-3">
                <div className="text-[11px] font-medium text-slate-500">Lifetime Defects</div>
                <div className="mt-1 text-sm font-bold text-slate-900">
                  {insights.totalSeriousDefects} serious
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {insights.totalAdvisories} advisories / minor
                </div>
              </div>
            </div>
          </div>

          {/* Vehicle Specification Card */}
          <div className="cv-card rounded-2xl p-5">
            <h2 className="mb-3 text-sm font-bold text-slate-900">Vehicle Specification</h2>
            <dl className="divide-y divide-slate-100 text-xs sm:text-sm">
              {[
                ['Registration', item.candidate.formatted],
                ['Make', dvla?.make ?? dvsa?.make ?? '—'],
                ['Model', dvsa?.model ?? '—'],
                ['Year & Age', displayYear ? `${displayYear}${insights.vehicleAgeLabel ? ` (${insights.vehicleAgeLabel} old)` : ''}` : '—'],
                ['First Registered', dvla?.monthOfFirstRegistration ?? dvsa?.firstUsedDate ?? '—'],
                ['Colour', displayColour ?? '—'],
                ['Fuel Type', displayFuel ?? '—'],
                [
                  'Engine Capacity',
                  dvla?.engineCapacity ? `${dvla.engineCapacity.toLocaleString()} cc` : '—',
                ],
                [
                  'CO₂ Emissions & Tax Band',
                  dvla?.co2Emissions !== undefined
                    ? `${dvla.co2Emissions} g/km${insights.co2Band ? ` · ${insights.co2Band}` : ''}`
                    : '—',
                ],
                ['Euro Status', dvla?.euroStatus ?? '—'],
                ['Type Approval', dvla?.typeApproval ?? '—'],
                ['Revenue Weight', dvla?.revenueWeight ? `${dvla.revenueWeight.toLocaleString()} kg` : '—'],
                ['Wheelplan', dvla?.wheelplan ?? '—'],
                [
                  'Last V5C Issued',
                  dvla?.dateOfLastV5CIssued
                    ? `${dvla.dateOfLastV5CIssued}${insights.keeperDurationLabel ? ` (${insights.keeperDurationLabel})` : ''}`
                    : '—',
                ],
              ].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="text-right font-semibold text-slate-900">{value}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Customer-Facing Data Sources & Transparency Limitations (#7, #13, #29) */}
          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/90 p-4 text-[11px] leading-relaxed text-slate-500 space-y-1.5">
            <div className="font-bold text-slate-700">
              Data Sources, Verification Tiers &amp; Limitations
            </div>
            <p>
              <strong>Official Gov &amp; Commercial Bureaux:</strong> DVLA VES, DVSA MOT History,
              Experian AutoCheck (Finance, Stolen PNC, MIAFTR Write-Off), Auto Trader Valuation, and
              SalvageGuide reflect records held at the timestamp shown. Unrecorded private repairs,
              off-register finance, or newly reported thefts may not appear immediately.
            </p>
            <p>
              <strong>Web OSINT &amp; AI Guidance:</strong> Historical adverts, photos, buying
              priorities, and UK repair cost estimates are AI-assisted guidance—not an independent
              mechanical inspection or financial guarantee. Always verify VIN, V5C, and physical
              condition before purchasing.
            </p>
          </div>
        </div>
      )}

      {/* TAB 2: Unified Chronological Life Story Timeline */}
      {activeTab === 'timeline' && <VehicleTimeline item={item} />}

      {/* TAB 3: On-Site Viewing Co-Pilot */}
      {activeTab === 'copilot' &&
        (canAccessBuyerPass ? (
          <Suspense
            fallback={
              <div className="cv-card flex items-center justify-center gap-2 rounded-2xl p-8 text-xs font-semibold text-blue-600">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Loading Viewing Co-Pilot…</span>
              </div>
            }
          >
            <LazyViewingCopilotCard item={item} apiMode={apiMode} />
          </Suspense>
        ) : (
          <section className="cv-card rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <Lock className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-slate-900">
                  On-Site Viewing Co-Pilot
                </h2>
                <p className="text-xs text-slate-500">
                  Interactive checklist, AI Advert Contradiction Auditor &amp; Viewing Photo Fault
                  Diagnosis
                </p>
              </div>
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none select-none space-y-2.5 blur-[4px] opacity-75"
            >
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-bold text-slate-800">
                Interactive Pass/Issue Checklist + Saved Buyer Notes
              </div>
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 text-xs font-bold text-indigo-900">
                Advert Cross-Check — Paste Auto Trader / Facebook listing to spot seller lies
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3 text-xs font-bold text-amber-900">
                Snap Dashboard Warning Lights, Tyres or Brakes for Instant £ Repair Cost
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenPaywall}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white shadow-sm hover:bg-blue-700"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Unlock Viewing Co-Pilot with Buyer Pass or Trade Pro</span>
            </button>
          </section>
        ))}

      {/* TAB 4: MOT & Mileage */}
      {activeTab === 'mot' && (
        <div className="space-y-4">
          <MileageChart motTests={motTests} />

          <div className="cv-card rounded-2xl p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                MOT History ({motTests.length})
              </h2>
              {motTests.length > 0 && (
                <div className="flex items-center gap-2 text-xs font-semibold text-blue-600">
                  <button type="button" onClick={() => toggleAllTests(true)}>
                    Expand all
                  </button>
                  <span className="text-slate-300">·</span>
                  <button type="button" onClick={() => toggleAllTests(false)}>
                    Collapse
                  </button>
                </div>
              )}
            </div>

            {motTests.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                No DVSA MOT tests recorded yet.
              </p>
            ) : (
              <div className="space-y-2.5">
                {motTests.map((test, idx) => {
                  const key = test.motTestNumber ?? String(idx);
                  const isExpanded = expandedTests[key] ?? idx < 2;
                  const isPass = test.testResult === 'PASSED';

                  return (
                    <div
                      key={key}
                      className="overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-50/50"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedTests((prev) => ({ ...prev, [key]: !isExpanded }))
                        }
                        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50"
                      >
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              isPass
                                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                                : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                            }`}
                          >
                            {isPass ? 'PASS' : 'FAIL'}
                          </span>
                          <span className="text-sm font-bold text-slate-900">
                            {test.completedDate.slice(0, 10)}
                          </span>
                          <span className="text-xs font-semibold text-slate-600">
                            {typeof test.odometerValue === 'number'
                              ? `${test.odometerValue.toLocaleString()} ${test.odometerUnit ?? 'mi'}`
                              : 'N/A'}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span>
                            {test.defects.length} item{test.defects.length === 1 ? '' : 's'}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
                          )}
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="border-t border-slate-200/70 bg-white px-4 py-3">
                          {test.defects.length === 0 ? (
                            <p className="text-xs font-medium text-emerald-700">
                              Clean pass with zero advisories or defects.
                            </p>
                          ) : (
                            <ul className="space-y-2">
                              {test.defects.map((defect, dIdx) => (
                                <li
                                  key={`${key}-d-${dIdx}`}
                                  className="flex items-start gap-2 text-xs leading-relaxed text-slate-700"
                                >
                                  <span
                                    className={`mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                      DEFECT_BADGE_STYLES[defect.type]
                                    }`}
                                  >
                                    {defect.type}
                                  </span>
                                  <span>{defect.text}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Web Intel (Photo Gallery Strip + Car Sales & Auction Adverts + Web/Forum/Social Mentions) */}
      {activeTab === 'osint' && (
        <div className="space-y-5">
          {!canAccessBuyerPass && (totalWebHits > 0 || photos.length > 0) ? (
            <section className="cv-card rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">
                    Deep Web History Discovered ({adverts.length} Advert
                    {adverts.length === 1 ? '' : 's'} · {sightings.length} Mention
                    {sightings.length === 1 ? '' : 's'} · {photos.length} Photo
                    {photos.length === 1 ? '' : 's'})
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Historical car sales adverts, auction prices, forum threads &amp; direct source
                    links for {item.candidate.formatted}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">
                  Buyer Pass
                </span>
              </div>

              <div
                aria-hidden="true"
                className="pointer-events-none select-none space-y-2.5 blur-[5px] opacity-75"
              >
                {adverts.slice(0, 2).map((adv) => (
                  <div
                    key={adv.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                  >
                    <div className="font-bold text-slate-900">
                      {adv.platform} · {adv.price || 'Historical Price'} · {adv.title}
                    </div>
                    <p className="mt-1 line-clamp-2 text-slate-600">{adv.snippet}</p>
                  </div>
                ))}
                {sightings.slice(0, 2).map((s) => (
                  <div
                    key={s.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                  >
                    <div className="font-bold text-slate-900">
                      {s.sourceDomain} · {s.title}
                    </div>
                    <p className="mt-1 line-clamp-2 text-slate-600">{s.snippet}</p>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={onOpenPaywall}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white shadow-sm hover:bg-blue-700"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Unlock All {totalWebHits} Links &amp; {photos.length} Verified Photos</span>
              </button>
            </section>
          ) : (
          <>
          {/* 1. Photo Gallery Strip */}
          {photos.length > 0 && (
            <section className="cv-card rounded-2xl p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ImageIcon className="h-4 w-4 text-blue-600" />
                  <h2 className="text-sm font-bold text-slate-900">
                    Vehicle Photo Gallery ({photos.length})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectTab('photos')}
                  className="text-xs font-semibold text-blue-600 hover:underline"
                >
                  View all
                </button>
              </div>

              <div className="no-scrollbar flex gap-3 overflow-x-auto pb-1">
                {photos.map((photo, index) => {
                  const platformLabel = getPhotoPlatformLabel(
                    photo.sourceDomain || photo.domain,
                    photo.sourceUrl,
                  );
                  return (
                    <div
                      key={photo.id}
                      className="flex w-60 shrink-0 flex-col justify-between overflow-hidden rounded-xl border border-slate-200/90 bg-slate-50"
                    >
                      <div>
                        <button
                          type="button"
                          onClick={() => setLightboxIndex(index)}
                          className="relative block w-full overflow-hidden bg-slate-100 focus:outline-none"
                        >
                          <FallbackImage
                            imageUrl={photo.imageUrl}
                            thumbnailUrl={photo.thumbnailUrl}
                            alt={photo.title}
                            className="aspect-[16/10] w-full object-cover transition-transform duration-300 hover:scale-[1.03]"
                          />
                          <span className="absolute left-2 top-2 rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-bold text-slate-800 shadow-xs">
                            {platformLabel}
                          </span>
                        </button>
                        <div className="space-y-1.5 p-2.5">
                          <PhotoOcrBadge
                            status={photo.ocrStatus}
                            detectedPlates={photo.detectedPlates}
                            confidence={photo.confidence}
                            compact
                          />
                          {photo.visualSummary && (
                            <p className="line-clamp-2 text-[11px] leading-snug text-slate-600">
                              {photo.visualSummary}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-1.5 border-t border-slate-200/70 bg-white px-2.5 py-2">
                        <span className="truncate text-[11px] font-medium text-slate-500">
                          {photo.sourceDomain || photo.domain}
                        </span>
                        <a
                          href={photo.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-bold text-blue-600 hover:underline"
                        >
                          Open Source Post
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 2. Car Sales & Auction Adverts */}
          <section className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-2">
                <Tag className="h-4 w-4 text-blue-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  Car Sales &amp; Auction Adverts ({adverts.length})
                </h2>
              </div>
              <span className="text-[11px] font-medium text-slate-500">
                Current &amp; historical UK listings
              </span>
            </div>

            {adverts.length === 0 ? (
              <div className="cv-card rounded-2xl p-5 text-center">
                <p className="text-xs font-semibold text-slate-700">
                  No indexed sales or auction adverts found for {item.candidate.formatted}
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {[
                    {
                      label: 'Search Auto Trader / Classifieds',
                      href: `https://www.google.co.uk/search?q=${encodeURIComponent(`("${item.candidate.formatted}" OR "${item.candidate.normalised}") (site:autotrader.co.uk OR site:carandclassic.com OR site:pistonheads.com OR site:ebay.co.uk OR site:gumtree.com)`)}`,
                    },
                    {
                      label: 'Search Salvage & Auctions',
                      href: `https://www.google.co.uk/search?q=${encodeURIComponent(`("${item.candidate.formatted}" OR "${item.candidate.normalised}") (copart OR synetiq OR salvage OR "collecting cars" OR auction OR "cat s" OR "cat n")`)}`,
                    },
                  ].map((link) => (
                    <a
                      key={link.label}
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                    >
                      <span>{link.label}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {adverts.map((adv) => {
                  const segments = splitSnippetByVrm(adv.snippet, item.candidate.normalised);
                  return (
                    <article key={adv.id} className="cv-card overflow-hidden rounded-2xl p-4">
                      <div className="flex flex-col gap-3.5 sm:flex-row">
                        {(adv.imageUrl || adv.thumbnailUrl) && (
                          <div className="w-full shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 sm:w-40">
                            <FallbackImage
                              imageUrl={adv.imageUrl}
                              thumbnailUrl={adv.thumbnailUrl}
                              alt={adv.title}
                              className="aspect-[16/10] h-full w-full object-cover sm:aspect-auto sm:h-28"
                            />
                          </div>
                        )}

                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-700 ring-1 ring-blue-200">
                              {adv.platform}
                            </span>
                            {adv.lotNumber && (
                              <span className="rounded-full bg-indigo-50 px-2 py-0.5 font-mono text-[10px] font-bold text-indigo-700 ring-1 ring-indigo-200">
                                {adv.lotNumber}
                              </span>
                            )}
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                                ADVERT_STATUS_STYLES[adv.status]
                              }`}
                            >
                              {adv.status}
                            </span>
                            {adv.price && (
                              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-extrabold text-emerald-700 ring-1 ring-emerald-200">
                                {adv.price}
                              </span>
                            )}
                            {adv.mileage && (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                {adv.mileage}
                              </span>
                            )}
                            {adv.publishedDate && (
                              <span className="text-[11px] text-slate-400">
                                {adv.publishedDate}
                              </span>
                            )}
                          </div>

                          <h3 className="text-sm font-bold text-slate-900">{adv.title}</h3>

                          <p className="text-xs leading-relaxed text-slate-600">
                            {segments.map((seg, idx) =>
                              seg.highlighted ? (
                                <mark
                                  key={idx}
                                  className="rounded bg-amber-100 px-1 font-mono font-bold text-slate-900"
                                >
                                  {seg.text}
                                </mark>
                              ) : (
                                <span key={idx}>{seg.text}</span>
                              ),
                            )}
                          </p>

                          {adv.sourceNote && (
                            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                              <span>{adv.sourceNote}</span>
                            </div>
                          )}

                          <div className="flex justify-end pt-1">
                            <a
                              href={adv.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-blue-700"
                            >
                              <span>Open Advert</span>
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* 3. Web, Forum & Social Mentions */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-blue-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  Web, Forum &amp; Social Mentions ({sightings.length})
                </h2>
              </div>

              {sightings.length > 0 && (
                <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
                  {(
                    ['All', 'Forums', 'Spotted / Social', 'News & Other'] as SightingFilter[]
                  ).map((filter) => {
                    const count = sightings.filter((s) =>
                      matchesSightingFilter(s.category, filter),
                    ).length;
                    const active = sightingFilter === filter;
                    return (
                      <button
                        key={filter}
                        type="button"
                        onClick={() => setSightingFilter(filter)}
                        className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                          active
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {filter} ({count})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {filteredSightings.length === 0 ? (
              <div className="cv-card space-y-3 rounded-2xl p-5 text-center">
                <p className="text-xs font-semibold text-slate-700">
                  No verified forum or social sightings found for {item.candidate.formatted}
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {[
                    {
                      label: 'UK Forums & Reddit',
                      href: `https://www.google.co.uk/search?q=${encodeURIComponent(`("${item.candidate.formatted}" OR "${item.candidate.normalised}") (pistonheads OR reddit OR forum OR owners)`)}`,
                    },
                    {
                      label: 'PlatesMania UK',
                      href: `https://platesmania.com/uk/gallery.php?nomer=${encodeURIComponent(item.candidate.normalised)}`,
                    },
                  ].map((link) => (
                    <a
                      key={link.label}
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                    >
                      <span>{link.label}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredSightings.map((sighting) => {
                  const segments = splitSnippetByVrm(
                    sighting.snippet,
                    item.candidate.normalised,
                  );
                  return (
                    <article key={sighting.id} className="cv-card rounded-2xl p-4">
                      <div className="flex flex-col gap-3 sm:flex-row">
                        {(sighting.imageUrl || sighting.thumbnailUrl) && (
                          <div className="w-full shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 sm:w-32">
                            <FallbackImage
                              imageUrl={sighting.imageUrl}
                              thumbnailUrl={sighting.thumbnailUrl}
                              alt={sighting.title}
                              className="aspect-[16/10] h-full w-full object-cover sm:aspect-auto sm:h-24"
                            />
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                                CATEGORY_BADGE_STYLES[sighting.category]
                              }`}
                            >
                              {sighting.category}
                            </span>
                            <span className="text-xs font-semibold text-blue-600">
                              {sighting.sourceDomain}
                            </span>
                            {sighting.date && (
                              <span className="text-xs text-slate-400">{sighting.date}</span>
                            )}
                          </div>

                          <h3 className="mt-1.5 text-sm font-bold text-slate-900">
                            {sighting.title}
                          </h3>

                          <p className="mt-1 text-xs leading-relaxed text-slate-600 sm:text-sm">
                            {segments.map((seg, idx) =>
                              seg.highlighted ? (
                                <mark
                                  key={idx}
                                  className="rounded bg-amber-100 px-1 font-mono font-bold text-slate-900"
                                >
                                  {seg.text}
                                </mark>
                              ) : (
                                <span key={idx}>{seg.text}</span>
                              ),
                            )}
                          </p>

                          {sighting.sourceNote && (
                            <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                              <span>{sighting.sourceNote}</span>
                            </div>
                          )}

                          <div className="mt-3 flex flex-wrap justify-end gap-2">
                            {sighting.sourceNote && (
                              <a
                                href={`https://www.google.co.uk/search?tbm=isch&q=${encodeURIComponent(`"${item.candidate.formatted}" ${displayMake ?? ''}`.trim())}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                              >
                                <ImageIcon className="h-3.5 w-3.5" />
                                <span>Cached Images</span>
                              </a>
                            )}
                            <a
                              href={sighting.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-100 px-3 text-xs font-bold text-slate-800 hover:bg-blue-50 hover:text-blue-700"
                            >
                              <span>View Source</span>
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
          </>
          )}
        </div>
      )}

      {/* TAB 4: Indexed Photos */}
      {activeTab === 'photos' && (
        <div className="space-y-5">
          {!canAccessBuyerPass && totalPhotosCount > 0 ? (
            <section className="cv-card rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">
                    {totalPhotosCount} Verified Vehicle Photo{totalPhotosCount === 1 ? '' : 's'}{' '}
                    Found
                  </h2>
                  <p className="text-xs text-slate-500">
                    Historical auction, advert &amp; web photos matched to {item.candidate.formatted}
                  </p>
                </div>
                <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">
                  Buyer Pass
                </span>
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none grid select-none grid-cols-2 gap-3 blur-[8px] opacity-70"
              >
                {photos.slice(0, 2).map((p) => (
                  <div key={p.id} className="overflow-hidden rounded-xl bg-slate-200">
                    <FallbackImage
                      imageUrl={p.imageUrl}
                      thumbnailUrl={p.thumbnailUrl}
                      alt="Locked vehicle photo"
                      className="aspect-[16/10] w-full object-cover"
                    />
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={onOpenPaywall}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white shadow-sm hover:bg-blue-700"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Unlock All {totalPhotosCount} Verified Photos &amp; Source Links</span>
              </button>
            </section>
          ) : (
          <>
          {/* Salvage Auction Photos Section */}
          {salvagePhotos.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-2">
                  <Gavel className="h-4 w-4 text-rose-600" />
                  <h2 className="text-sm font-bold text-slate-900">
                    Salvage Auction Photos ({salvagePhotos.length})
                  </h2>
                </div>
                <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700 ring-1 ring-rose-200">
                  SalvageGuide
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {salvagePhotos.map((salvagePhoto) => (
                  <SalvagePhotoTile key={salvagePhoto.key} photo={salvagePhoto} />
                ))}
              </div>
            </section>
          )}

          {/* Web & Social Verified Photos */}
          {photos.length === 0 && salvagePhotos.length === 0 ? (
            <div className="cv-card space-y-4 rounded-2xl p-6 text-center">
              <div>
                <p className="text-sm font-bold text-slate-800">
                  No verified photos found for {item.candidate.formatted}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Unrelated products and partial plate matches are filtered out. Search spotting galleries directly:
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {[
                  {
                    label: 'PlatesMania Photos',
                    href: `https://platesmania.com/uk/gallery.php?nomer=${encodeURIComponent(item.candidate.normalised)}`,
                  },
                  {
                    label: 'Flickr Car Spots',
                    href: `https://www.flickr.com/search/?text=${encodeURIComponent(`"${item.candidate.formatted}"`)}`,
                  },
                  {
                    label: 'Google Exact Images',
                    href: `https://www.google.co.uk/search?tbm=isch&q=${encodeURIComponent(`"${item.candidate.formatted}" ${displayMake ?? ''}`.trim())}`,
                  },
                ].map((link) => (
                  <a
                    key={link.label}
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                  >
                    <span>{link.label}</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ))}
              </div>
            </div>
          ) : photos.length > 0 ? (
            <section className="space-y-3">
              {salvagePhotos.length > 0 && (
                <div className="flex items-center gap-2 px-1">
                  <ImageIcon className="h-4 w-4 text-blue-600" />
                  <h2 className="text-sm font-bold text-slate-900">
                    Web &amp; Classified Photos ({photos.length})
                  </h2>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {photos.map((photo, index) => {
                  const platformLabel = getPhotoPlatformLabel(
                    photo.sourceDomain || photo.domain,
                    photo.sourceUrl,
                  );
                  return (
                    <div
                      key={photo.id}
                      className="cv-card flex flex-col justify-between overflow-hidden rounded-2xl"
                    >
                      <div>
                        <button
                          type="button"
                          onClick={() => setLightboxIndex(index)}
                          className="relative block w-full overflow-hidden bg-slate-100 focus:outline-none"
                        >
                          <FallbackImage
                            imageUrl={photo.imageUrl}
                            thumbnailUrl={photo.thumbnailUrl}
                            alt={photo.title}
                            className="aspect-[16/10] w-full object-cover transition-transform duration-300 hover:scale-[1.02]"
                          />
                          <span className="absolute left-2.5 top-2.5 rounded-full bg-white/95 px-2.5 py-0.5 text-[11px] font-bold text-slate-800 shadow-xs">
                            {platformLabel}
                          </span>
                        </button>

                        <div className="space-y-2 p-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <PhotoOcrBadge
                              status={photo.ocrStatus}
                              detectedPlates={photo.detectedPlates}
                              confidence={photo.confidence}
                            />
                          </div>
                          <p className="line-clamp-1 text-xs font-bold text-slate-900">
                            {photo.title}
                          </p>
                          {photo.visualSummary && (
                            <p className="text-xs leading-relaxed text-slate-600">
                              {photo.visualSummary}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-3.5 py-2.5">
                        <span className="truncate text-[11px] font-medium text-slate-500">
                          {photo.sourceDomain || photo.domain}
                        </span>
                        <a
                          href={photo.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl bg-blue-600 px-3 text-xs font-bold text-white transition-colors hover:bg-blue-700"
                        >
                          <span>Open Source Post</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}
          </>
          )}
        </div>
      )}

      {/* Clean Lightbox Modal */}
      {activePhoto && lightboxIndex !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activePhoto.title}
          onClick={() => setLightboxIndex(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl overflow-hidden rounded-3xl bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                    {getPhotoPlatformLabel(
                      activePhoto.sourceDomain || activePhoto.domain,
                      activePhoto.sourceUrl,
                    )}
                  </span>
                  <PhotoOcrBadge
                    status={activePhoto.ocrStatus}
                    detectedPlates={activePhoto.detectedPlates}
                    confidence={activePhoto.confidence}
                  />
                </div>
                <h3 className="truncate text-sm font-bold text-slate-900">{activePhoto.title}</h3>
                {activePhoto.visualSummary && (
                  <p className="text-xs text-slate-600">{activePhoto.visualSummary}</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2 pl-2">
                <a
                  href={activePhoto.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-700"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open Source Post
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxIndex(null)}
                  aria-label="Close photo viewer"
                  className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="relative bg-slate-100">
              <FallbackImage
                imageUrl={activePhoto.imageUrl}
                thumbnailUrl={activePhoto.thumbnailUrl}
                alt={activePhoto.title}
                className="max-h-[70vh] w-full object-contain"
              />
              {photos.length > 1 && (
                <>
                  <button
                    type="button"
                    aria-label="Previous photo"
                    onClick={() =>
                      setLightboxIndex((lightboxIndex - 1 + photos.length) % photos.length)
                    }
                    className="absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/95 text-slate-900 shadow-md hover:bg-white"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next photo"
                    onClick={() => setLightboxIndex((lightboxIndex + 1) % photos.length)}
                    className="absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/95 text-slate-900 shadow-md hover:bg-white"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500">
              <span>Tap arrows to browse</span>
              <a
                href={activePhoto.imageUrl}
                download={`${item.candidate.normalised.toLowerCase()}-photo-${lightboxIndex + 1}.svg`}
                className="inline-flex items-center gap-1 font-semibold text-blue-600 hover:underline"
              >
                <Download className="h-3.5 w-3.5" />
                Save
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
