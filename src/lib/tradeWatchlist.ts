import type { ScanBatchItem } from '../types/plateIntel';
import { supabase } from './supabaseClient';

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

interface RawWatchlistRow {
  normalised_vrm: string;
  formatted_vrm: string;
  vehicle_title: string;
  target_bid_gbp: number | null;
  note: string | null;
  saved_at: string;
}

export async function fetchCloudWatchlist(userId: string): Promise<TradeWatchlistItem[]> {
  if (!supabase || !userId) return loadTradeWatchlist(userId);
  try {
    const { data, error } = await supabase
      .from('user_watchlist')
      .select('normalised_vrm, formatted_vrm, vehicle_title, target_bid_gbp, note, saved_at')
      .eq('user_id', userId)
      .order('saved_at', { ascending: false })
      .limit(150);

    if (error || !Array.isArray(data)) return loadTradeWatchlist(userId);
    const mapped: TradeWatchlistItem[] = (data as RawWatchlistRow[]).map((row) => ({
      normalisedVrm: row.normalised_vrm,
      formattedVrm: row.formatted_vrm,
      vehicleTitle: row.vehicle_title,
      targetBidGbp: row.target_bid_gbp ?? undefined,
      note: row.note ?? undefined,
      savedAt: row.saved_at,
    }));
    saveTradeWatchlist(mapped, userId);
    return mapped;
  } catch {
    return loadTradeWatchlist(userId);
  }
}

export async function upsertCloudWatchlistItem(
  userId: string,
  entry: TradeWatchlistItem,
): Promise<void> {
  if (!supabase || !userId) return;
  try {
    await supabase.from('user_watchlist').upsert(
      {
        user_id: userId,
        normalised_vrm: entry.normalisedVrm,
        formatted_vrm: entry.formattedVrm,
        vehicle_title: entry.vehicleTitle,
        target_bid_gbp: entry.targetBidGbp ?? null,
        note: entry.note ?? null,
        saved_at: entry.savedAt,
      },
      { onConflict: 'user_id,normalised_vrm' },
    );
  } catch {
    // Non-blocking
  }
}

export async function removeCloudWatchlistItem(
  userId: string,
  normalisedVrm: string,
): Promise<void> {
  if (!supabase || !userId) return;
  try {
    await supabase
      .from('user_watchlist')
      .delete()
      .eq('user_id', userId)
      .eq('normalised_vrm', normalisedVrm);
  } catch {
    // Non-blocking
  }
}
