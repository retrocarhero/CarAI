import { lazy, Suspense, useEffect, useState, type FC } from 'react';
import { Loader2 } from 'lucide-react';
import {
  bindPartnerAttributionToAccount,
  captureAffiliateFromLocation,
  getStoredAffiliateAttribution,
  type AffiliateAttribution,
} from '../lib/affiliate';
import { useAuth } from '../contexts/AuthContext';
import { useRouter } from './router';
import { HomePage } from './pages/HomePage';

const LazyScannerApp = lazy(() => import('../App'));
const LazyCheckVehiclePage = lazy(() =>
  import('./pages/CheckVehiclePage').then((m) => ({ default: m.CheckVehiclePage })),
);
const LazySampleReportPage = lazy(() =>
  import('./pages/SampleReportPage').then((m) => ({ default: m.SampleReportPage })),
);
const LazyPricingPage = lazy(() =>
  import('./pages/PricingPage').then((m) => ({ default: m.PricingPage })),
);
const LazyAccountPage = lazy(() =>
  import('./pages/AccountPage').then((m) => ({ default: m.AccountPage })),
);
const LazyGuidesPage = lazy(() =>
  import('./pages/GuidesPage').then((m) => ({ default: m.GuidesPage })),
);
const LazyLegalPage = lazy(() =>
  import('./pages/LegalPage').then((m) => ({ default: m.LegalPage })),
);
const LazyTradeLandingPage = lazy(() =>
  import('./pages/TradeLandingPage').then((m) => ({ default: m.TradeLandingPage })),
);
const LazyTradeRegisterPage = lazy(() =>
  import('./pages/TradeRegisterPage').then((m) => ({ default: m.TradeRegisterPage })),
);
const LazyTradeDashboardPage = lazy(() =>
  import('./pages/TradeDashboardPage').then((m) => ({ default: m.TradeDashboardPage })),
);
const LazyTradeAdminPage = lazy(() =>
  import('./pages/TradeAdminPage').then((m) => ({ default: m.TradeAdminPage })),
);
const LazyPartnersPage = lazy(() =>
  import('./pages/PartnersPage').then((m) => ({ default: m.PartnersPage })),
);
const LazyPartnerPortalPage = lazy(() =>
  import('./pages/PartnerPortalPage').then((m) => ({ default: m.PartnerPortalPage })),
);
const LazyPartnerAdminPage = lazy(() =>
  import('./pages/PartnerAdminPage').then((m) => ({ default: m.PartnerAdminPage })),
);

const RouteFallback: FC = () => (
  <div className="flex min-h-screen items-center justify-center gap-2 bg-[#F7F9FC] text-sm text-slate-600">
    <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
    <span>Loading Car AI…</span>
  </div>
);

/**
 * Top-level router for the Car AI consumer website.
 * - Captures affiliate referral links (`/r/:code` and `?ref=` / `?via=`) across all pages.
 * - Lazy-loads secondary pages and the existing multi-plate scanner workspace (`/app`)
 *   so the homepage remains fast and lean.
 * - On native Capacitor Android, `src/main.tsx` bypasses this router and renders `<App />`
 *   directly to preserve the existing Android app with zero regression.
 */
export const WebsiteApp: FC = () => {
  const { user } = useAuth();
  const { location, navigate } = useRouter();
  const [affiliate, setAffiliate] = useState<AffiliateAttribution | null>(() =>
    getStoredAffiliateAttribution(),
  );

  const pathname = location.pathname.replace(/\/+$/, '') || '/';

  // Capture `?ref=` / `?via=` on any route and handle `/r/:code` dedicated referral URLs
  useEffect(() => {
    const refMatch = pathname.match(/^\/r\/([^/]+)$/i);
    const explicitCode = refMatch?.[1];

    void captureAffiliateFromLocation(explicitCode).then((attr) => {
      if (attr) setAffiliate(attr);
      if (refMatch) {
        navigate('/', { replace: true });
      }
    });
  }, [pathname, location.search, navigate]);

  // Persist referral attribution onto authenticated account so it survives across devices & checkout
  useEffect(() => {
    if (user?.id && affiliate?.code) {
      void bindPartnerAttributionToAccount(user.id);
    }
  }, [user?.id, affiliate?.code]);

  // Existing multi-plate scanner workspace (preserved intact)
  if (pathname === '/app' || pathname.startsWith('/app/')) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyScannerApp />
      </Suspense>
    );
  }

  // Dedicated check & report route (`/check` and `/check/:vrm`)
  const checkMatch = pathname.match(/^\/check\/([^/]+)$/i);
  if (pathname === '/check' || checkMatch) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyCheckVehiclePage rawVrm={checkMatch?.[1]} affiliate={affiliate} />
      </Suspense>
    );
  }

  if (pathname === '/sample-report') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazySampleReportPage affiliate={affiliate} />
      </Suspense>
    );
  }

  if (pathname === '/pricing') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyPricingPage affiliate={affiliate} />
      </Suspense>
    );
  }

  if (pathname === '/account' || pathname === '/login' || pathname === '/signin') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyAccountPage affiliate={affiliate} />
      </Suspense>
    );
  }

  const guideMatch = pathname.match(/^\/guides\/([^/]+)$/i);
  if (pathname === '/guides' || guideMatch) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyGuidesPage slug={guideMatch?.[1]} affiliate={affiliate} />
      </Suspense>
    );
  }

  if (pathname === '/trade') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyTradeLandingPage affiliate={affiliate} />
      </Suspense>
    );
  }

  if (pathname === '/trade/register') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyTradeRegisterPage affiliate={affiliate} />
      </Suspense>
    );
  }

  if (pathname === '/trade/dashboard' || pathname.startsWith('/trade/dashboard/')) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyTradeDashboardPage affiliate={affiliate} />
      </Suspense>
    );
  }

  if (pathname === '/admin/trade' || pathname.startsWith('/admin/trade/')) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyTradeAdminPage />
      </Suspense>
    );
  }

  if (pathname === '/partners') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyPartnersPage affiliate={affiliate} />
      </Suspense>
    );
  }

  if (pathname === '/partners/portal' || pathname.startsWith('/partners/portal/')) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyPartnerPortalPage affiliate={affiliate} />
      </Suspense>
    );
  }

  if (pathname === '/admin/partners' || pathname.startsWith('/admin/partners/')) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyPartnerAdminPage />
      </Suspense>
    );
  }

  if (pathname === '/privacy') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyLegalPage kind="privacy" affiliate={affiliate} />
      </Suspense>
    );
  }

  if (pathname === '/terms') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LazyLegalPage kind="terms" affiliate={affiliate} />
      </Suspense>
    );
  }

  // Homepage (and safe fallback for unknown paths)
  return <HomePage affiliate={affiliate} />;
};
