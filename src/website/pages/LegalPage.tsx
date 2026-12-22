import type { FC } from 'react';
import type { AffiliateAttribution } from '../../lib/affiliate';
import { SiteLayout } from '../components/SiteLayout';
import { usePageMeta } from '../router';

export const LegalPage: FC<{ kind: 'privacy' | 'terms'; affiliate?: AffiliateAttribution | null }> = ({
  kind,
  affiliate = null,
}) => {
  const isPrivacy = kind === 'privacy';

  usePageMeta({
    title: isPrivacy ? 'Privacy & Data Retention — Car AI' : 'Terms & Supplier Licensing — Car AI',
    description: isPrivacy
      ? 'How Car AI handles account data, vehicle lookup logs, report snapshots, and data deletion requests.'
      : 'Car AI terms of service, data source attribution, AI advisory disclaimer, and supplier licensing terms.',
    canonicalPath: isPrivacy ? '/privacy' : '/terms',
  });

  return (
    <SiteLayout affiliateNotice={affiliate}>
      <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:py-20">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-700">Legal</p>
        <h1 className="mt-2 font-display text-3xl font-extrabold text-[#071120] sm:text-4xl">
          {isPrivacy ? 'Privacy & data retention' : 'Terms & supplier licensing'}
        </h1>
        <p className="mt-3 text-xs text-slate-500">Last updated: December 2026</p>

        <div className="mt-10 space-y-8 border-t border-[#DCE3EE] pt-8 text-sm leading-relaxed text-slate-700">
          {isPrivacy ? (
            <>
              <section>
                <h2 className="font-display text-lg font-bold text-[#071120]">1. Account &amp; report data</h2>
                <p className="mt-2">
                  When you create a Car AI account, we store your email address, authentication
                  identifiers, subscription/credit status, saved vehicles, and generated report
                  snapshots in Supabase so you can access your account across the website and
                  Android application.
                </p>
              </section>
              <section>
                <h2 className="font-display text-lg font-bold text-[#071120]">2. Payments</h2>
                <p className="mt-2">
                  Web payments are processed by Stripe and Android in-app purchases by Google Play.
                  Car AI does not collect or store payment card numbers. We store only non-card
                  identifiers (such as Stripe customer/subscription IDs and billing event logs) to
                  verify entitlements and prevent duplicate credit awards.
                </p>
              </section>
              <section>
                <h2 className="font-display text-lg font-bold text-[#071120]">3. Guest lookups &amp; rate limiting</h2>
                <p className="mt-2">
                  Guest initial DVLA and DVSA lookups are rate-limited using a one-way SHA-256 hash
                  of the caller&apos;s IP address to prevent automated abuse. Raw IP addresses are
                  not stored in our usage log table.
                </p>
              </section>
              <section>
                <h2 className="font-display text-lg font-bold text-[#071120]">4. Cookies, local storage &amp; affiliate attribution</h2>
                <p className="mt-2">
                  Car AI uses strictly necessary browser storage to maintain your signed-in session
                  and account preferences. If you arrive through a partner referral link (such as{' '}
                  <code>/r/CODE</code> or <code>?ref=CODE</code>), we store the referral code in
                  your browser for up to 30 days so qualifying purchases can be attributed to that
                  partner. Partner links may result in Car AI paying a commission to the referring
                  creator or partner at no extra cost to you.
                </p>
              </section>
              <section>
                <h2 className="font-display text-lg font-bold text-[#071120]">5. Data retention, support &amp; account deletion</h2>
                <p className="mt-2">
                  You can delete your account at any time from <strong>Account → Settings</strong>.
                  Retained report snapshots remain subject to applicable commercial supplier data
                  retention and licensing requirements. For privacy enquiries or UK GDPR requests,
                  contact <code>support@carintelligence.co.uk</code>.
                </p>
              </section>
            </>
          ) : (
            <>
              <section>
                <h2 className="font-display text-lg font-bold text-[#071120]">1. Verified records vs. AI guidance</h2>
                <p className="mt-2">
                  Car AI combines official and commercial vehicle data sources (including DVLA,
                  DVSA, and third-party providers accessed via One Auto API such as Experian
                  AutoCheck, SalvageGuide, and Auto Trader) with public web search indexing and
                  AI-generated inspection guidance. AI output is advisory, does not alter verified
                  supplier records, and is not a substitute for an independent physical inspection
                  or legal verification with a finance lender.
                </p>
              </section>
              <section>
                <h2 className="font-display text-lg font-bold text-[#071120]">2. Availability &amp; partial results</h2>
                <p className="mt-2">
                  Vehicle data depends on upstream external suppliers. Where a supplier fails to
                  respond or returns incomplete data, Car AI marks that section as unavailable or
                  incomplete and never represents missing data as a clear check.
                </p>
              </section>
              <section>
                <h2 className="font-display text-lg font-bold text-[#071120]">3. Supplier licensing &amp; permitted use</h2>
                <p className="mt-2">
                  Reports are provided for your personal purchasing evaluation (or internal trade
                  appraisal where authorised under a separate trade agreement). Automated scraping, bulk redistribution, or
                  reselling of supplier-provided provenance, valuation, or salvage imagery is
                  prohibited. Long-term retention and caching of third-party records remain subject
                  to the respective supplier licence terms.
                </p>
              </section>
              <section>
                <h2 className="font-display text-lg font-bold text-[#071120]">4. Credits, digital content cancellation &amp; refunds</h2>
                <p className="mt-2">
                  Report credits are reserved when a paid check begins and committed once official
                  supplier records return; if an upstream supplier check fails or times out, the
                  reserved credit is automatically released back to your account so you are not
                  charged for a failed report. Re-viewing an already-unlocked registration does not
                  deduct another credit.
                </p>
                <p className="mt-2">
                  <strong>Digital content notice (UK Consumer Contracts Regulations 2013):</strong>{' '}
                  Vehicle intelligence reports are digital content supplied immediately on request.
                  By requesting immediate report generation, you acknowledge that once generation
                  begins your statutory 14-day cancellation right no longer applies to the consumed
                  credit. Unused report credits within 14 days of purchase or billing disputes can
                  be raised with <code>support@carintelligence.co.uk</code>. Trade packages are
                  agreed separately via <code>trade@carintelligence.co.uk</code>.
                </p>
              </section>
              <section>
                <h2 className="font-display text-lg font-bold text-[#071120]">5. Customer support &amp; operator details</h2>
                <p className="mt-2">
                  For customer support, refunds, or data queries contact{' '}
                  <code>support@carintelligence.co.uk</code>. For trade accounts contact{' '}
                  <code>trade@carintelligence.co.uk</code>. Registered UK legal entity name,
                  Companies House number, and registered office address are published here upon
                  commercial launch sign-off.
                </p>
              </section>
            </>
          )}
        </div>
      </div>
    </SiteLayout>
  );
};
