import { useState, type FC, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BarChart3,
  CheckCircle2,
  Gift,
  Handshake,
  Loader2,
  Percent,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import type { AffiliateAttribution } from '../../lib/affiliate';
import { submitPartnerApplication } from '../../lib/partnerProgrammeApi';
import { SiteLayout } from '../components/SiteLayout';
import { Link, usePageMeta } from '../router';

const PLATFORMS = [
  'YouTube',
  'TikTok',
  'Instagram',
  'Facebook',
  'X / Twitter',
  'Blog / Website',
  'Podcast',
  'Motoring Forum / Community',
  'Other',
];

const AUDIENCE_SIZES = [
  'Under 5,000',
  '5,000 – 25,000',
  '25,000 – 100,000',
  '100,000 – 500,000',
  '500,000+',
];

const CONTENT_CATEGORIES = [
  'Used Car Buying & Reviews',
  'Car Flipping & Auctions',
  'Mechanic / Diagnostic / Inspection',
  'Performance & Enthusiast Cars',
  'EV & Hybrid Advice',
  'Personal Finance & Motoring Costs',
  'General Automotive Entertainment',
  'Other',
];

export const PartnersPage: FC<{ affiliate?: AffiliateAttribution | null }> = ({
  affiliate = null,
}) => {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [creatorName, setCreatorName] = useState('');
  const [primaryPlatform, setPrimaryPlatform] = useState('YouTube');
  const [socialUrlsText, setSocialUrlsText] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [audienceSize, setAudienceSize] = useState('5,000 – 25,000');
  const [contentCategory, setContentCategory] = useState('Used Car Buying & Reviews');
  const [country, setCountry] = useState('United Kingdom');
  const [proposedCollaboration, setProposedCollaboration] = useState('');
  const [consentPrivacy, setConsentPrivacy] = useState(false);
  const [consentTerms, setConsentTerms] = useState(false);
  const [consentDisclosure, setConsentDisclosure] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedResult, setSubmittedResult] = useState<{
    applicationId: string;
    message: string;
  } | null>(null);

  usePageMeta({
    title: 'Car AI Partner Programme — Creators & Motoring Publishers',
    description:
      'Partner with Car AI to help UK drivers avoid hidden vehicle history risks. Offer exclusive retail audience discounts, access live tracking, and earn agreed commissions.',
    canonicalPath: '/partners',
  });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const socialUrls = socialUrlsText
      .split(/[\n,]+/)
      .map((u) => u.trim())
      .filter((u) => u.length > 0);

    setSubmitting(true);
    try {
      const res = await submitPartnerApplication({
        fullName,
        email,
        creatorName,
        primaryPlatform,
        socialUrls,
        websiteUrl: websiteUrl.trim() || undefined,
        audienceSize,
        contentCategory,
        country,
        proposedCollaboration,
        consentPrivacy,
        consentTerms,
        consentDisclosure,
      });
      setSubmittedResult({
        applicationId: res.applicationId,
        message: res.message,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to submit your application right now.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SiteLayout affiliateNotice={affiliate}>
      {/* Hero section */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#0046D5] via-[#0057FF] to-[#0B3AA8] py-16 text-white sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-center gap-10 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-wider text-white ring-1 ring-white/25">
                <Handshake className="h-3.5 w-3.5 text-[#FFD426]" />
                Car AI Retail Partner Programme
              </span>
              <h1 className="mt-5 font-display text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
                Help your audience buy smarter —{' '}
                <span className="text-[#FF8A3D]">partner with Car AI.</span>
              </h1>
              <p className="mt-4 max-w-2xl text-base leading-relaxed text-blue-100 sm:text-lg">
                Work directly with our UK vehicle intelligence team. Share verified DVLA, MOT,
                Experian provenance, salvage auction, and AI buying insights with your viewers
                under a tailored commercial partnership.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <a
                  href="#apply"
                  className="inline-flex h-12 items-center gap-2 rounded-xl bg-white px-6 text-sm font-extrabold text-[#0057FF] shadow-md transition-colors hover:bg-blue-50"
                >
                  <span>Apply to become a partner</span>
                  <ArrowRight className="h-4 w-4" />
                </a>
                <Link
                  to="/partners/portal"
                  className="inline-flex h-12 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-5 text-sm font-bold text-white backdrop-blur-xs transition-colors hover:bg-white/20"
                >
                  <span>Existing partner login</span>
                </Link>
              </div>
              <p className="mt-4 text-xs text-blue-100/90">
                Retail consumer report programme only · Individual commercial terms agreed upon
                approval · Zero obligation.
              </p>
            </div>

            <div className="lg:col-span-5">
              <div className="rounded-3xl border border-white/20 bg-white/10 p-6 backdrop-blur-md">
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#FFD426]">
                  How partnerships work
                </p>
                <ol className="mt-4 space-y-4 text-sm">
                  <li className="flex items-start gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-xs font-extrabold text-[#0057FF]">
                      1
                    </span>
                    <div>
                      <p className="font-bold text-white">Submit your channel profile</p>
                      <p className="text-xs text-blue-100">
                        We review every application manually to ensure a genuine audience fit.
                      </p>
                    </div>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-xs font-extrabold text-[#0057FF]">
                      2
                    </span>
                    <div>
                      <p className="font-bold text-white">Agree tailored commercial terms</p>
                      <p className="text-xs text-blue-100">
                        Discount codes, commission structure, and attribution terms are confirmed
                        in your portal before launch.
                      </p>
                    </div>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-xs font-extrabold text-[#0057FF]">
                      3
                    </span>
                    <div>
                      <p className="font-bold text-white">Track performance &amp; settlements</p>
                      <p className="text-xs text-blue-100">
                        Monitor clicks, free checks, retail conversions, and payout statements in
                        real time.
                      </p>
                    </div>
                  </li>
                </ol>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Benefits grid */}
      <section className="bg-[#F4F7FC] py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <span className="inline-flex rounded-full bg-white px-3.5 py-1 text-xs font-extrabold uppercase tracking-wider text-[#0057FF] ring-1 ring-[#0057FF]/15">
              Why partner with Car AI
            </span>
            <h2 className="mt-3 font-display text-3xl font-extrabold text-slate-950 sm:text-4xl">
              Built for UK automotive creators &amp; publishers
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 sm:text-base">
              Give your viewers real buying protection while tracking every stage of the customer
              journey transparently.
            </p>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                icon: Wallet,
                title: 'Earn commission on referred retail sales',
                body: 'Receive individually agreed commissions on verified, qualifying consumer vehicle report purchases made through your links or codes.',
              },
              {
                icon: Percent,
                title: 'Exclusive audience discounts',
                body: 'Offer your followers a dedicated promotional code or automatic referral link discount across eligible Car AI retail report packs.',
              },
              {
                icon: Gift,
                title: 'Complimentary demo reports (where approved)',
                body: 'Request approved demonstration report credits to feature real UK vehicle checks authentically inside your videos, articles, or reels.',
              },
              {
                icon: BarChart3,
                title: 'Live funnel & conversion analytics',
                body: 'See referred visitors, free checks, sign-ups, completed retail purchases, conversion rates, and earnings in your private creator portal.',
              },
              {
                icon: Award,
                title: 'Clear settlement statements',
                body: 'Review pending, approved, available, and settled commissions with formal payout statements once agreed holding periods clear.',
              },
              {
                icon: ShieldCheck,
                title: 'Transparent, compliant attribution',
                body: 'Server-verified Stripe checkout tracking protects your referrals across sign-up and checkout while respecting UK ASA/CMA disclosure rules.',
              },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-xs"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#EEF4FF] text-[#0057FF]">
                  <item.icon className="h-5 w-5" />
                </div>
                <h3 className="mt-4 font-display text-lg font-extrabold text-slate-950">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.body}</p>
              </div>
            ))}
          </div>

          <div className="mt-8 rounded-2xl border border-slate-200 bg-white px-5 py-4 text-xs leading-relaxed text-slate-600">
            <strong className="font-bold text-slate-900">Programme scope &amp; disclosures:</strong>{' '}
            The Car AI Partner Programme applies exclusively to retail consumer report purchases
            (1-car, 2-car, and 3-car packs). Trade subscriptions, dealership accounts, B2B bulk
            reports, and third-party integration transactions are excluded. Commercial arrangements
            are agreed individually upon approval and no specific commission rate or level of
            earnings is guaranteed.
          </div>
        </div>
      </section>

      {/* Application Form */}
      <section id="apply" className="bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
          <div className="text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF4FF] px-3.5 py-1 text-xs font-extrabold uppercase tracking-wider text-[#0057FF]">
              <Sparkles className="h-3.5 w-3.5" />
              Partner application
            </span>
            <h2 className="mt-3 font-display text-3xl font-extrabold text-slate-950">
              Tell us about your channel
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Applications are reviewed by our team. Active promotional codes and commission
              eligibility begin only after approval and acceptance of your commercial agreement.
            </p>
          </div>

          {submittedResult ? (
            <div className="mt-8 rounded-3xl border border-emerald-200 bg-emerald-50 p-8 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
              <h3 className="mt-4 font-display text-2xl font-extrabold text-emerald-950">
                Application received
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-emerald-900">
                {submittedResult.message}
              </p>
              {submittedResult.applicationId && (
                <p className="mt-3 font-mono text-xs text-emerald-800">
                  Reference: {submittedResult.applicationId}
                </p>
              )}
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <Link
                  to="/partners/portal"
                  className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-700 px-5 text-sm font-bold text-white hover:bg-emerald-800"
                >
                  <span>Go to Partner Portal</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  to="/"
                  className="inline-flex h-11 items-center rounded-xl border border-emerald-300 bg-white px-5 text-sm font-bold text-emerald-900 hover:bg-emerald-100/60"
                >
                  Return home
                </Link>
              </div>
            </div>
          ) : (
            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="mt-8 space-y-5 rounded-3xl border border-slate-200 bg-[#F9FBFF] p-6 shadow-xs sm:p-8"
            >
              {error && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-700">
                    Full name *
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Morgan"
                    className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-700">
                    Email address *
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="alex@channel.co.uk"
                    className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-700">
                    Creator or channel name *
                  </label>
                  <input
                    type="text"
                    required
                    value={creatorName}
                    onChange={(e) => setCreatorName(e.target.value)}
                    placeholder="UK Car Buyer Daily"
                    className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-700">
                    Primary social platform *
                  </label>
                  <select
                    value={primaryPlatform}
                    onChange={(e) => setPrimaryPlatform(e.target.value)}
                    className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none"
                  >
                    {PLATFORMS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-700">
                    Audience size *
                  </label>
                  <select
                    value={audienceSize}
                    onChange={(e) => setAudienceSize(e.target.value)}
                    className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none"
                  >
                    {AUDIENCE_SIZES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-700">
                    Content category *
                  </label>
                  <select
                    value={contentCategory}
                    onChange={(e) => setContentCategory(e.target.value)}
                    className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none"
                  >
                    {CONTENT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-700">
                    Country *
                  </label>
                  <input
                    type="text"
                    required
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-700">
                    Social media URLs (one per line)
                  </label>
                  <textarea
                    rows={3}
                    value={socialUrlsText}
                    onChange={(e) => setSocialUrlsText(e.target.value)}
                    placeholder="https://youtube.com/@yourchannel&#10;https://instagram.com/yourhandle"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-700">
                    Website URL (optional)
                  </label>
                  <input
                    type="url"
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                    placeholder="https://yourwebsite.co.uk"
                    className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none"
                  />
                  <p className="mt-2 text-xs text-slate-500">
                    Provide active public links so our team can review your content quality and UK
                    audience relevance.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wide text-slate-700">
                  Proposed collaboration *
                </label>
                <textarea
                  rows={4}
                  required
                  minLength={10}
                  value={proposedCollaboration}
                  onChange={(e) => setProposedCollaboration(e.target.value)}
                  placeholder="Tell us how you'd feature Car AI (e.g. used car buying guides, auction walkarounds, inspection videos, links in descriptions) and what audience discount would work best."
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none"
                />
              </div>

              {/* Consent & compliance declarations */}
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-700">
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    required
                    checked={consentPrivacy}
                    onChange={(e) => setConsentPrivacy(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0057FF]"
                  />
                  <span>
                    I consent to Car AI processing my application details in accordance with the{' '}
                    <Link to="/privacy" className="font-semibold text-[#0057FF] underline">
                      Privacy Policy
                    </Link>
                    .
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    required
                    checked={consentTerms}
                    onChange={(e) => setConsentTerms(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0057FF]"
                  />
                  <span>
                    I understand that partner approval is discretionary, applies to retail consumer
                    reports only, and requires accepting an individual commercial agreement before
                    promotional codes or commission eligibility become active.
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    required
                    checked={consentDisclosure}
                    onChange={(e) => setConsentDisclosure(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0057FF]"
                  />
                  <span>
                    I confirm I will clearly label affiliate links and promotional codes in line
                    with UK ASA/CMA advertising disclosure rules (e.g. #Ad / Paid Partnership) and
                    will not make unverified claims about vehicle checks or supplier guarantees.
                  </span>
                </label>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#0057FF] px-6 text-sm font-extrabold text-white shadow-md shadow-[#0057FF]/25 transition-colors hover:bg-[#0046D5] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Submitting application…</span>
                  </>
                ) : (
                  <>
                    <span>Submit partner application</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </section>
    </SiteLayout>
  );
};
