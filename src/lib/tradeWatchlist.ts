import type { ScanBatchItem } from '../types/plateIntel';

export interface TradeWatchlistItem {
  normalisedVrm: string;
  formattedVrm: string;
  vehicleTitle: string;
  targetBidGbp?: number;
  note?: string;
  savedAt: string;
}

const WATCHLIST_PREFIX = 'carai.trade_watchlist.v2.';

function watchlistKey(userId?: string | null): string {
  return `${WATCHLIST_PREFIX}${userId || 'anon'}`;
}

export function loadTradeWatchlist(userId?: string | null): TradeWatchlistItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(watchlistKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as TradeWatchlistItem[]) : [];
  } catch {
    return [];
  }
}

export function saveTradeWatchlist(items: TradeWatchlistItem[], userId?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(watchlistKey(userId), JSON.stringify(items.slice(0, 150)));
  } catch {
    // Ignore quota errors
  }
}

export function toggleWatchlistVehicle(
  existing: TradeWatchlistItem[],
  item: ScanBatchItem,
  userId?: string | null,
): TradeWatchlistItem[] {
  const exists = existing.some((w) => w.normalisedVrm === item.candidate.normalised);
  if (exists) {
    const next = existing.filter((w) => w.normalisedVrm !== item.candidate.normalised);
    saveTradeWatchlist(next, userId);
    return next;
  }

  const dvla = item.vehicleData?.dvla;
  const dvsa = item.vehicleData?.dvsa;
  const vehicleTitle =
    [dvla?.yearOfManufacture, dvla?.make ?? dvsa?.make, dvsa?.model].filter(Boolean).join(' ') ||
    item.candidate.vehicleHint ||
    'UK Vehicle';

  const entry: TradeWatchlistItem = {
    normalisedVrm: item.candidate.normalised,
    formattedVrm: item.candidate.formatted,
    vehicleTitle,
    targetBidGbp: item.provenanceData?.valuation?.tradeValuation ?? undefined,
    savedAt: new Date().toISOString(),
  };

  const next = [entry, ...existing];
  saveTradeWatchlist(next, userId);
  return next;
}

export function updateWatchlistTarget(
  existing: TradeWatchlistItem[],
  normalisedVrm: string,
  patch: Partial<Pick<TradeWatchlistItem, 'targetBidGbp' | 'note'>>,
  userId?: string | null,
): TradeWatchlistItem[] {
  const next = existing.map((w) =>
    w.normalisedVrm === normalisedVrm ? { ...w, ...patch } : w,
  );
  saveTradeWatchlist(next, userId);
  return next;
}
