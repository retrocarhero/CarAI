import { useCallback, useEffect, useState, type FC } from 'react';
import {
  Bookmark,
  CheckCircle2,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  LogOut,
  RefreshCw,
  Settings,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { AuthScreen } from '../../components/AuthScreen';
import { UkPlateBadge } from '../../components/UkPlateBadge';
import {
  deleteCurrentAccount,
  fetchUserBillingProfile,
  type BillingHistoryItem,
  type UserBillingProfile,
} from '../../lib/billing';
import { deleteCloudFreeReport, fetchCloudReports } from '../../lib/cloudReports';
import {
  fetchCloudWatchlist,
  removeCloudWatchlistItem,
  type TradeWatchlistItem,
} from '../../lib/tradeWatchlist';
import type { ScanBatchItem, ScanHistoryEntry } from '../../types/plateIntel';
import type { AffiliateAttribution } from '../../lib/affiliate';
import { SiteLayout } from '../components/SiteLayout';
import { Link, usePageMeta, useRouter } from '../router';

type AccountTab = 'reports' | 'saved' | 'billing' | 'settings';

function formatEventLabel(eventType: string): string {
  if (eventType === 'checkout.session.completed') return 'Checkout payment completed';
  if (eventType === 'customer.subscription.updated') return 'Subscription updated';
  if (eventType === 'customer.subscription.deleted') return 'Subscription ended';
  if (eventType === 'google_play.verified') return 'Google Play purchase verified';
  return eventType.replace(/[._]/g, ' ');
}

function historyEntryToBatchItem(entry: ScanHistoryEntry): ScanBatchItem {
  return {
    id: entry.id,
    candidate: {
      id: `cand-${entry.id}`,
      rawText: entry.vrm,
      normalised: entry.normalisedVrm,
      formatted: entry.vrm,
      confidence: 1,
      confirmed: true,
      source: entry.source,
      vehicleHint: [entry.yearOfManufacture, entry.make, entry.model].filter(Boolean).join(' ') || entry.vrm,
      ambiguousChars: false,
    },
    stages: {
      ocr: 'success',
      vehicle: entry.vehicleData ? 'success' : 'idle',
      osint: entry.osintData ? 'success' : 'idle',
      salvage: entry.salvageData ? 'success' : 'idle',
      provenance: entry.provenanceData ? 'success' : 'idle',
    },
    vehicleData: entry.vehicleData,
    osintData: entry.osintData,
    salvageData: entry.salvageData ?? null,
    salvageError: null,
    provenanceData: entry.provenanceData ?? null,
    provenanceError: null,
    errors: [],
    startedAt: entry.scannedAt,
    completedAt: entry.scannedAt,
  };
}

export const AccountPage: FC<{ affiliate?: AffiliateAttribution | null }> = ({
  affiliate = null,
}) => {
  const { user, loading: authLoading, signOut } = useAuth();
  const { location, navigate } = useRouter();
  const [tab, setTab] = useState<AccountTab>('reports');
  const [profile, setProfile] = useState<UserBillingProfile | null>(null);
  const [reports, setReports] = useState<ScanHistoryEntry[]>([]);
  const [watchlist, setWatchlist] = useState<TradeWatchlistItem[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  usePageMeta({
    title: 'My Account — Car AI',
    description: 'Manage your Car AI vehicle reports, saved vehicles, credits, and account settings.',
    canonicalPath: '/account',
    noIndex: true,
  });

  const refreshAll = useCallback(async () => {
    if (!user?.id) return;
    setLoadingData(true);
    try {
      const [p, r, w] = await Promise.all([
        fetchUserBillingProfile(user.id),
        fetchCloudReports(user.id),
        fetchCloudWatchlist(user.id),
      ]);
      setProfile(p);
      setReports(r);
      setWatchlist(w);
    } finally {
      setLoadingData(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (user?.id) {
      void refreshAll();
    } else {
      setProfile(null);
      setReports([]);
      setWatchlist([]);
    }
  }, [user?.id, refreshAll]);

  const params = new URLSearchParams(location.search);
  const checkoutSuccess = params.get('checkout') === 'success';

  // Poll entitlement briefly when returning from Stripe Checkout so webhook updates show promptly
  useEffect(() => {
    if (!checkoutSuccess || !user?.id) return;
    const timers = [1500, 3500, 7000].map((ms) => setTimeout(() => void refreshAll(), ms));
    return () => timers.forEach(clearTimeout);
  }, [checkoutSuccess, user?.id, refreshAll]);

  const handleDownloadPdf = async (entry: ScanHistoryEntry) => {
    setDownloadingId(entry.id);
    try {
      const { exportBrandedPdfReport } = await import('../../lib/pdfReport');
      await exportBrandedPdfReport(historyEntryToBatchItem(entry));
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Unable to export PDF report.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDeleteFreeReport = async (entry: ScanHistoryEntry) => {
    if (!user?.id || !entry.cloudReportId || entry.isPaid) return;
    await deleteCloudFreeReport(user.id, entry.cloudReportId);
    setReports((prev) => prev.filter((r) => r.id !== entry.id));
  };

  const handleRemoveSaved = async (vrm: string) => {
    if (!user?.id) return;
    await removeCloudWatchlistItem(user.id, vrm);
    setWatchlist((prev) => prev.filter((w) => w.normalisedVrm !== vrm));
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    try {
      await deleteCurrentAccount();
      navigate('/');
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Could not delete account.');
      setDeleting(false);
    }
  };

  if (authLoading) {
    return (
      <SiteLayout affiliateNotice={affiliate}>
        <div className="flex min-h-[55vh] items-center justify-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
          <span>Checking session…</span>
        </div>
      </SiteLayout>
    );
  }

  if (!user) {
    return (
      <SiteLayout affiliateNotice={affiliate}>
        <div className="mx-auto max-w-md px-4 py-12">
          <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white [&>div]:min-h-0 [&>div]:bg-white [&>div]:py-8">
            <AuthScreen />
          </div>
          <p className="mt-4 text-center text-xs text-slate-500">
            Use the same email and password across the Car AI website and Android app.
          </p>
        </div>
      </SiteLayout>
    );
  }

  const billingHistory: BillingHistoryItem[] = profile?.billingHistory ?? [];

  return (
    <SiteLayout affiliateNotice={affiliate}>
      <div className="border-b border-[#DCE3EE] bg-white">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-blue-700">
                Customer account
              </p>
              <h1 className="mt-1 font-display text-2xl font-extrabold text-[#071120] sm:text-3xl">
                {user.email}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void refreshAll()}
                disabled={loadingData}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 text-xs font-semibold text-[#071120] hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingData ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
              <Link
                to="/app"
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 text-xs font-semibold text-[#071120] hover:bg-slate-50"
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>Scanner</span>
              </Link>
              <button
                type="button"
                onClick={() => void signOut()}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          </div>

          {checkoutSuccess && (
            <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <span>
                Payment received. Your Car AI entitlement updates automatically once Stripe
                confirms the webhook (usually a few seconds — click Refresh if it hasn&apos;t
                updated yet).
              </span>
            </div>
          )}

          {statusNote && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              {statusNote}
            </div>
          )}

          {/* Entitlement summary strip */}
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-[#DCE3EE] bg-[#F7F9FC] p-4">
              <p className="text-xs text-slate-500">Current plan</p>
              <p className="mt-1 font-display text-lg font-bold capitalize text-[#071120]">
                {(profile?.planTier ?? 'free').replace('_', ' ')}
              </p>
              {profile?.planExpiresAt && (
                <p className="mt-0.5 text-xs text-slate-500">
                  Renews / expires {new Date(profile.planExpiresAt).toLocaleDateString('en-GB')}
                </p>
              )}
            </div>

            <div className="rounded-xl border border-[#DCE3EE] bg-[#F7F9FC] p-4">
              <p className="text-xs text-slate-500">
                {profile?.planTier === 'trade_pro' ? 'Monthly usage' : 'Available report credits'}
              </p>
              <p className="mt-1 font-display text-lg font-bold text-[#071120]">
                {profile?.planTier === 'trade_pro'
                  ? `${profile.tradeProUsed} / ${profile.tradeProLimit} checks`
                  : `${profile?.buyerPassCredits ?? 0} ${
                      (profile?.buyerPassCredits ?? 0) === 1 ? 'credit' : 'credits'
                    }`}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                {profile?.unlockedVrms.length ?? 0} unlocked vehicle
                {(profile?.unlockedVrms.length ?? 0) === 1 ? '' : 's'}
              </p>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-[#071120] bg-[#071120] p-4 text-white">
              <div>
                <p className="text-xs text-blue-200">Need more full reports?</p>
                <p className="mt-1 text-sm font-semibold">
                  Top up with a 1, 2, or 3-car report bundle.
                </p>
              </div>
              <Link
                to="/pricing"
                className="mt-3 inline-flex w-fit items-center gap-1.5 text-xs font-semibold text-blue-300 hover:text-white"
              >
                <span>View packages</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>

          {/* Account tabs */}
          <div className="mt-8 flex gap-1 overflow-x-auto border-b border-transparent no-scrollbar">
            {(
              [
                { id: 'reports', label: `Previous reports (${reports.length})`, icon: FileText },
                { id: 'saved', label: `Saved vehicles (${watchlist.length})`, icon: Bookmark },
                { id: 'billing', label: `Purchase history (${billingHistory.length})`, icon: CreditCard },
                { id: 'settings', label: 'Settings', icon: Settings },
              ] as Array<{ id: AccountTab; label: string; icon: typeof FileText }>
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  tab === item.id
                    ? 'bg-[#071120] text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-[#071120]'
                }`}
              >
                <item.icon className="h-4 w-4" />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
        {tab === 'reports' && (
          <div className="space-y-4">
            {reports.length === 0 ? (
              <div className="rounded-xl border border-[#DCE3EE] bg-white p-10 text-center">
                <p className="text-sm font-semibold text-[#071120]">No saved reports yet</p>
                <p className="mt-1 text-xs text-slate-500">
                  Run a vehicle check while signed in and your report snapshot will appear here.
                </p>
                <Link
                  to="/check"
                  className="mt-4 inline-flex rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
                >
                  Check a vehicle
                </Link>
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white divide-y divide-slate-100">
                {reports.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <UkPlateBadge vrm={entry.vrm} size="sm" />
                      <div>
                        <p className="text-sm font-bold text-[#071120]">
                          {[entry.yearOfManufacture, entry.make, entry.model]
                            .filter(Boolean)
                            .join(' ') || entry.vrm}
                        </p>
                        <p className="text-xs text-slate-500">
                          {new Date(entry.scannedAt).toLocaleString('en-GB')} ·{' '}
                          <span className={entry.isPaid ? 'font-semibold text-blue-700' : ''}>
                            {entry.isPaid ? 'Full paid report' : 'Free preview'}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/check/${encodeURIComponent(entry.normalisedVrm)}?reportId=${encodeURIComponent(entry.id)}`}
                        className="inline-flex h-9 items-center rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#071120] hover:bg-slate-50"
                      >
                        Open snapshot
                      </Link>
                      {entry.isPaid && (
                        <button
                          type="button"
                          disabled={downloadingId === entry.id}
                          onClick={() => void handleDownloadPdf(entry)}
                          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-[#071120] px-3 text-xs font-semibold text-white hover:bg-[#132542] disabled:opacity-60"
                        >
                          {downloadingId === entry.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          <span>PDF</span>
                        </button>
                      )}
                      {!entry.isPaid && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteFreeReport(entry)}
                          aria-label={`Delete free report for ${entry.vrm}`}
                          className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <p className="text-xs text-slate-500">
              Paid report snapshots are preserved as immutable records of what was returned at the
              time of purchase, subject to applicable supplier licensing and retention rules.
            </p>
          </div>
        )}

        {tab === 'saved' && (
          <div>
            {watchlist.length === 0 ? (
              <div className="rounded-xl border border-[#DCE3EE] bg-white p-10 text-center">
                <p className="text-sm font-semibold text-[#071120]">No saved vehicles yet</p>
                <p className="mt-1 text-xs text-slate-500">
                  Save any vehicle from a report dossier to compare it across web and Android.
                </p>
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-[#DCE3EE] bg-white divide-y divide-slate-100">
                {watchlist.map((item) => (
                  <div
                    key={item.normalisedVrm}
                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                  >
                    <div className="flex items-center gap-3">
                      <UkPlateBadge vrm={item.formattedVrm} size="sm" />
                      <div>
                        <p className="text-sm font-bold text-[#071120]">{item.vehicleTitle}</p>
                        <p className="text-xs text-slate-500">
                          Saved {new Date(item.savedAt).toLocaleDateString('en-GB')}
                          {item.targetBidGbp ? ` · Target £${item.targetBidGbp.toLocaleString()}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/check/${encodeURIComponent(item.normalisedVrm)}`}
                        className="inline-flex h-9 items-center rounded-lg border border-[#CBD5E1] px-3 text-xs font-semibold text-[#071120] hover:bg-slate-50"
                      >
                        Check vehicle
                      </Link>
                      <button
                        type="button"
                        onClick={() => void handleRemoveSaved(item.normalisedVrm)}
                        className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                        aria-label={`Remove ${item.formattedVrm}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'billing' && (
          <div>
            {billingHistory.length === 0 ? (
              <div className="rounded-xl border border-[#DCE3EE] bg-white p-10 text-center">
                <p className="text-sm font-semibold text-[#071120]">No billing events recorded yet</p>
                <p className="mt-1 text-xs text-slate-500">
                  Completed Stripe and Google Play transactions linked to your account appear here.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[#DCE3EE] bg-white">
                <table className="w-full min-w-[540px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#DCE3EE] bg-[#F7F9FC] text-xs font-semibold uppercase tracking-wider text-slate-600">
                      <th className="px-5 py-3">Date</th>
                      <th className="px-4 py-3">Event</th>
                      <th className="px-4 py-3">Plan</th>
                      <th className="px-4 py-3">Provider</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {billingHistory.map((ev) => (
                      <tr key={ev.eventId}>
                        <td className="px-5 py-3 text-xs text-slate-600">
                          {new Date(ev.processedAt).toLocaleString('en-GB')}
                        </td>
                        <td className="px-4 py-3 font-medium text-[#071120]">
                          {formatEventLabel(ev.eventType)}
                        </td>
                        <td className="px-4 py-3 text-xs capitalize text-slate-700">
                          {(ev.planTier ?? '—').replace('_', ' ')}
                        </td>
                        <td className="px-4 py-3 text-xs capitalize text-slate-500">
                          {ev.provider.replace('_', ' ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === 'settings' && (
          <div className="max-w-xl space-y-6">
            <div className="rounded-xl border border-[#DCE3EE] bg-white p-6">
              <h2 className="font-display text-base font-bold text-[#071120]">Account details</h2>
              <dl className="mt-4 space-y-3 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">Email address</dt>
                  <dd className="font-medium text-[#071120]">{user.email}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Cross-platform sync</dt>
                  <dd className="text-slate-600">
                    Shared automatically with the Car AI Android application when signed in with the
                    same account.
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-xl border border-rose-200 bg-white p-6">
              <h2 className="font-display text-base font-bold text-rose-900">Delete account</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Permanently removes your Car AI profile, saved reports, and watchlist. Active Stripe
                or Google Play subscriptions should be cancelled before deleting your account.
              </p>
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="mt-4 inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-rose-300 px-4 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Request account deletion</span>
                </button>
              ) : (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleDeleteAccount()}
                    className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-rose-700 px-4 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
                  >
                    {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Yes, permanently delete</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="inline-flex h-10 cursor-pointer items-center rounded-lg border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </SiteLayout>
  );
};
