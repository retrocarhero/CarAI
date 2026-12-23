import { useEffect, useState, type FC, type ReactNode } from 'react';
import { Menu, Smartphone, User, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { Link, useRouter } from '../router';
import { BrandMark } from './BrandMark';

interface SiteLayoutProps {
  children: ReactNode;
  /** Kept for backwards compatibility across callers; header now stays crisp & bright. */
  darkHeader?: boolean;
  /** Optional affiliate banner when visitor arrived via a valid referral link. */
  affiliateNotice?: { code: string; displayName?: string | null; discountCode?: string | null } | null;
}

const NAV_LINKS = [
  { to: '/check', label: 'Check a car' },
  { to: '/sample-report', label: 'Sample report' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/guides', label: 'Buying guides' },
  { to: '/trade', label: 'For Dealers' },
];

export const SiteLayout: FC<SiteLayoutProps> = ({
  children,
  affiliateNotice = null,
}) => {
  const { user } = useAuth();
  const { location } = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900">
      {affiliateNotice && (
        <div className="bg-[#0057FF] px-4 py-2 text-center text-xs font-medium text-white">
          <span>
            Welcome! Referred by{' '}
            <strong className="font-bold">
              {affiliateNotice.displayName || affiliateNotice.code}
            </strong>
            .
          </span>
          {affiliateNotice.discountCode && (
            <span className="ml-2">
              Use code{' '}
              <code className="rounded-md bg-white/20 px-1.5 py-0.5 font-mono text-[11px] font-extrabold text-[#FFD426]">
                {affiliateNotice.discountCode}
              </code>{' '}
              at checkout.
            </span>
          )}
          <span className="ml-2 text-blue-100/90">(Partner referral link)</span>
        </div>
      )}

      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link to="/" aria-label="Car AI home" className="shrink-0">
            <BrandMark tone="dark" />
          </Link>

          <nav aria-label="Primary navigation" className="hidden items-center gap-1 md:flex">
            {NAV_LINKS.map((item) => {
              const active =
                item.to === '/check'
                  ? location.pathname.startsWith('/check')
                  : item.to === '/guides'
                    ? location.pathname.startsWith('/guides')
                    : item.to === '/trade'
                      ? location.pathname === '/trade' || location.pathname.startsWith('/trade/')
                      : location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
                    active
                      ? 'bg-[#EEF4FF] text-[#0057FF]'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="hidden items-center gap-2.5 md:flex">
            <Link
              to="/app"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-950"
              title="Open multi-plate scanner workspace"
            >
              <Smartphone className="h-4 w-4 text-[#0057FF]" />
              <span>Scanner app</span>
            </Link>

            <Link
              to="/account"
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-900 shadow-2xs transition-colors hover:border-[#0057FF]/40 hover:bg-[#EEF4FF] hover:text-[#0057FF]"
            >
              <User className="h-4 w-4" />
              <span>{user ? 'My account' : 'Sign in'}</span>
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-800 hover:bg-slate-100 md:hidden"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {mobileOpen && (
          <div className="border-t border-slate-200 bg-white px-4 py-4 shadow-lg md:hidden">
            <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
              {NAV_LINKS.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className="rounded-xl px-3.5 py-3 text-base font-semibold text-slate-800 hover:bg-[#EEF4FF] hover:text-[#0057FF]"
                >
                  {item.label}
                </Link>
              ))}
              <Link
                to="/app"
                className="flex items-center gap-2 rounded-xl px-3.5 py-3 text-base font-semibold text-slate-800 hover:bg-[#EEF4FF] hover:text-[#0057FF]"
              >
                <Smartphone className="h-4 w-4 text-[#0057FF]" />
                <span>Multi-plate scanner</span>
              </Link>
              <div className="my-2 border-t border-slate-100" />
              <Link
                to="/account"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[#0057FF] px-4 text-sm font-bold text-white hover:bg-[#0046D5]"
              >
                <User className="h-4 w-4" />
                <span>{user ? 'My account & reports' : 'Sign in / Create account'}</span>
              </Link>
            </nav>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      {/* Single grounded dark-navy anchor footer */}
      <footer className="bg-[#0B162C] text-slate-300">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-4">
              <BrandMark tone="light" />
              <p className="text-sm leading-relaxed text-slate-400">
                Smart UK vehicle checks and AI-assisted buying intelligence. Know the whole story
                before you view, offer, or buy.
              </p>
              <p className="text-xs font-medium text-blue-300/90">
                Web &amp; companion Android app · One shared account
              </p>
            </div>

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-white">Explore</h3>
              <ul className="mt-4 space-y-2.5 text-sm">
                <li>
                  <Link to="/check" className="text-slate-400 hover:text-white">
                    Free vehicle check
                  </Link>
                </li>
                <li>
                  <Link to="/sample-report" className="text-slate-400 hover:text-white">
                    Sample report
                  </Link>
                </li>
                <li>
                  <Link to="/pricing" className="text-slate-400 hover:text-white">
                    Pricing &amp; bundles
                  </Link>
                </li>
                <li>
                  <Link to="/trade" className="text-slate-400 hover:text-white">
                    For dealers (Trade)
                  </Link>
                </li>
                <li>
                  <Link to="/partners" className="text-slate-400 hover:text-white">
                    Partner programme
                  </Link>
                </li>
                <li>
                  <Link to="/partners/portal" className="text-slate-400 hover:text-white">
                    Creator partner portal
                  </Link>
                </li>
                <li>
                  <a
                    href="mailto:trade@carintelligence.co.uk?subject=Car%20AI%20Trade%20Enquiry"
                    className="text-slate-400 hover:text-white"
                  >
                    Trade enquiries
                  </a>
                </li>
                <li>
                  <Link to="/app" className="text-slate-400 hover:text-white">
                    Multi-plate scanner
                  </Link>
                </li>
                <li>
                  <Link to="/account" className="text-slate-400 hover:text-white">
                    Customer account
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                Buying guides
              </h3>
              <ul className="mt-4 space-y-2.5 text-sm">
                <li>
                  <Link to="/guides" className="text-slate-400 hover:text-white">
                    All guides
                  </Link>
                </li>
                <li>
                  <Link
                    to="/guides/how-to-read-uk-mot-history"
                    className="text-slate-400 hover:text-white"
                  >
                    Reading UK MOT history
                  </Link>
                </li>
                <li>
                  <Link
                    to="/guides/outstanding-finance-and-write-off-categories"
                    className="text-slate-400 hover:text-white"
                  >
                    Finance &amp; Cat S / N explained
                  </Link>
                </li>
                <li>
                  <Link
                    to="/guides/used-car-viewing-checklist-uk"
                    className="text-slate-400 hover:text-white"
                  >
                    Used car viewing checklist
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                Legal &amp; data
              </h3>
              <ul className="mt-4 space-y-2.5 text-sm">
                <li>
                  <Link to="/privacy" className="text-slate-400 hover:text-white">
                    Privacy &amp; data retention
                  </Link>
                </li>
                <li>
                  <Link to="/terms" className="text-slate-400 hover:text-white">
                    Terms &amp; supplier licensing
                  </Link>
                </li>
              </ul>
              <p className="mt-4 text-xs leading-relaxed text-slate-400">
                Powered by DVLA, DVSA, and commercial providers via One Auto API (Experian,
                SalvageGuide, Brego, Cazana, MarketCheck, Solifi, CarGuide, AutoPredict, and OEM
                service portals). AI advice is advisory and never alters verified supplier records.
              </p>
            </div>
          </div>

          <div className="mt-12 flex flex-col items-start justify-between gap-3 border-t border-white/10 pt-6 text-xs text-slate-400 sm:flex-row sm:items-center">
            <p>© {new Date().getFullYear()} Car AI. All rights reserved.</p>
            <p>Payments processed securely by Stripe. Car AI never stores card details.</p>
          </div>
        </div>
      </footer>
    </div>
  );
};
