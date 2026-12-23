import { useMemo, useState, type FC } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Camera,
  CheckCircle2,
  ChevronDown,
  FileCheck2,
  FileText,
  Gauge,
  Gavel,
  ShieldCheck,
  Smartphone,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { Link, usePageMeta, useRouter } from '../router';
import { SiteLayout } from '../components/SiteLayout';
import { VrmSearchBar } from '../components/VrmSearchBar';
import { MultiCarBundleSection } from '../components/MultiCarBundleSection';
import { HowWeWorkSection } from '../components/HowWeWorkSection';
import type { AffiliateAttribution } from '../../lib/affiliate';

type PreviewTab = 'provenance' | 'mot' | 'valuation' | 'ai';

const REPORT_CHECKS = [
  {
    icon: Banknote,
    title: 'Finance, stolen, taxi & recalls',
    desc: 'Check active HP/PCP finance, police theft, MIAFTR write-offs, taxi use, and DVSA+SMMT recalls.',
    source: 'Experian · CarGuide · DVSA/SMMT',
  },
  {
    icon: Gavel,
    title: 'Salvage & historical adverts',
    desc: 'Uncover UK salvage lots, Cazana past listings, price history, and plate-matched web photos.',
    source: 'SalvageGuide · Cazana · Web AI',
  },
  {
    icon: Gauge,
    title: 'Mileage & OEM service history',
    desc: 'Cross-check DVSA MOTs, Experian independent mileage logs, and manufacturer digital service records.',
    source: 'DVSA · Experian NMR · OEM Portals',
  },
  {
    icon: TrendingUp,
    title: 'Valuations, depreciation & comps',
    desc: 'Brego current and 3-year future values, market desirability, and live UK comparable adverts.',
    source: 'Brego · MarketCheck UK',
  },
  {
    icon: FileCheck2,
    title: 'Spec, SMR & ownership costs',
    desc: '70+ technical fields, standard equipment, service intervals, 3-year SMR budget, fuel, VED & lifespan.',
    source: 'Solifi · AutoPredict · UK VED',
  },
  {
    icon: Camera,
    title: 'Car AI buying advice & checklist',
    desc: 'Vehicle-specific inspection checklist, known faults with £ repair ranges, and seller questions.',
    source: 'Car AI Intelligence',
  },
];

const FAQS = [
  {
    q: 'Do I need an account before checking a number plate?',
    a: 'Nope! Pop any valid UK registration into the box above and run a free initial check right away. You will see DVLA vehicle details, tax and MOT status, and full DVSA MOT history with zero sign-up wall. You only need an account if you want to unlock a paid report, save checks to your history, or run AI and web searches.',
  },
  {
    q: 'How do I tell official records apart from AI advice?',
    a: 'Every section in a Car AI report carries a clear label. Official and commercial records come straight from DVLA, DVSA, and providers accessed via One Auto API (Experian AutoCheck & NMR, SalvageGuide, CarGuide, OEM service portals, Cazana/Percayso, Brego, MarketCheck, Solifi, and AutoPredict). AI guidance sits separately to help you interpret patterns, check known model faults, and prep seller questions — it never edits factual records.',
  },
  {
    q: 'What if a data provider is down or returns nothing?',
    a: 'We never show a missing or failed check as "clear". If a supplier times out or fails, Car AI shows an amber warning so you know exactly what was and was not checked. Buyer Pass credits are only deducted once paid upstream data comes back.',
  },
  {
    q: 'What about private plates and plate transfers?',
    a: 'UK registrations can move between cars. Car AI pairs cached records with vehicle make, year of manufacture, and VIN checks where suppliers return them, reducing the risk of an older car’s history bleeding onto a newer one.',
  },
  {
    q: 'Can I use a promo or creator discount code?',
    a: 'Yes! Web payments run securely through Stripe Checkout, which has a built-in promo code box. Credits and subscriptions unlock automatically once Stripe confirms your payment server-side.',
  },
  {
    q: 'Do my credits and reports work on both web and Android?',
    a: 'Yes — sign in with the same email and password on the website and the companion Car AI Android app. Your remaining report credits, saved watchlist, and purchased reports stay synced automatically.',
  },
];

const PREVIEW_TABS: Array<{ id: PreviewTab; label: string }> = [
  { id: 'provenance', label: 'Provenance' },
  { id: 'mot', label: 'MOT & Mileage' },
  { id: 'valuation', label: 'Valuations' },
  { id: 'ai', label: 'AI Buying Guide' },
];

export const HomePage: FC<{ affiliate?: AffiliateAttribution | null }> = ({ affiliate = null }) => {
  const { navigate } = useRouter();
  const [previewTab, setPreviewTab] = useState<PreviewTab>('provenance');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [revealDamage, setRevealDamage] = useState(false);

  const structuredData = useMemo(
    () => [
      {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: 'Car AI',
        url: typeof window !== 'undefined' ? window.location.origin : 'https://carintelligence.co.uk',
      },
      {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'Car AI',
        url: typeof window !== 'undefined' ? window.location.origin : 'https://carintelligence.co.uk',
        potentialAction: {
          '@type': 'SearchAction',
          target: `${
            typeof window !== 'undefined' ? window.location.origin : 'https://carintelligence.co.uk'
          }/check/{search_term_string}`,
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: FAQS.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
      },
    ],
    [],
  );

  usePageMeta({
    title: 'Car AI — Check Any UK Car’s Real Story Before You Buy',
    description:
      'Instant free UK registration check with official DVLA & DVSA records, plus Experian finance & write-off checks, salvage & historical adverts, OEM service history, recalls, Brego valuations & depreciation, Solifi ownership forecasts, and AI buying advice.',
    canonicalPath: '/',
    structuredData,
  });

  const handleSearch = (normalisedVrm: string) => {
    navigate(`/check/${encodeURIComponent(normalisedVrm)}`);
  };

  return (
    <SiteLayout affiliateNotice={affiliate}>
      {/* 1. Bold Electric-Blue Hero Banner with White Text & UK-Yellow Highlight */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#0057FF] via-[#0050EB] to-[#003EC2] pb-16 pt-12 text-white sm:pb-24 sm:pt-16 lg:pb-24 lg:pt-20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-28 -top-24 h-[520px] w-[520px] rounded-full bg-white/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-24 bottom-0 h-[340px] w-[340px] rounded-full bg-[#FFD426]/15 blur-3xl"
        />

        <div className="relative mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-center gap-8 lg:grid-cols-12 lg:gap-4">
            {/* Left: Headline + UK Plate Search */}
            <div className="lg:col-span-6 lg:pr-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/12 px-3.5 py-1.5 text-xs font-bold text-white backdrop-blur-xs">
                <Sparkles className="h-3.5 w-3.5 text-[#FFD426]" />
                <span>UK vehicle checks + AI buying intelligence</span>
              </div>

              <h1 className="mt-5 font-display text-4xl font-extrabold leading-[1.06] tracking-tight text-white sm:text-5xl lg:text-[52px] xl:text-[54px]">
                Know the whole story{' '}
                <span className="text-[#FF7A29] drop-shadow-[0_2px_10px_rgba(7,17,32,0.25)]">
                  before you buy.
                </span>
              </h1>

              <p className="mt-5 max-w-lg text-base leading-relaxed text-blue-100 sm:text-lg">
                Spot hidden finance, salvage auction history, clocked miles, and pricey MOT trends
                in seconds — backed by clear, plain-English AI inspection advice.
              </p>

              <div className="mt-8">
                <VrmSearchBar
                  onSubmitVrm={handleSearch}
                  buttonLabel="Get free check"
                  placeholder="AB12 CDE"
                  variant="hero"
                  onDark
                />
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-blue-100 sm:text-sm">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#FFD426]" />
                  <span>Free DVLA &amp; MOT preview</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#FFD426]" />
                  <span>No account required</span>
                </span>
                <Link
                  to="/sample-report"
                  className="inline-flex items-center gap-1 font-bold text-[#FFD426] hover:text-white"
                >
                  <span>Try sample report</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>

            {/* Right: Prominent Car AI Mascot + White-Framed M3 Rollover Card */}
            <div className="relative lg:col-span-6 lg:pl-14 xl:pl-16">
              {/* Mobile/tablet prominent mascot standing above the M3 card */}
              <div className="relative -mb-12 flex justify-center lg:hidden">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-4 h-40 w-40 rounded-full bg-[#60A5FA]/35 blur-2xl"
                />
                <img
                  src="/images/car-ai-mascot.png"
                  alt="Car AI mascot holding a verified shield and scanning a car report"
                  className="relative z-20 h-48 w-48 object-contain drop-shadow-[0_18px_28px_rgba(7,17,32,0.45)] sm:h-56 sm:w-56"
                />
              </div>

              {/* Desktop large prominent mascot bridging the left copy and M3 card */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-4 -left-16 z-10 hidden h-64 w-64 rounded-full bg-[#60A5FA]/30 blur-3xl lg:block"
              />
              <img
                src="/images/car-ai-mascot.png"
                alt="Car AI mascot with glowing vehicle scanner pointing at the M3 report"
                className="pointer-events-none absolute -bottom-10 -left-20 z-20 hidden w-72 select-none object-contain drop-shadow-[0_24px_38px_rgba(7,17,32,0.5)] lg:block xl:-bottom-12 xl:-left-24 xl:w-[332px]"
              />
              <div
                onMouseEnter={() => setRevealDamage(true)}
                onMouseLeave={() => setRevealDamage(false)}
                className="group relative overflow-hidden rounded-3xl border border-white/25 bg-white p-2.5 shadow-[0_28px_70px_rgba(7,17,32,0.32)]"
              >
                <div className="relative aspect-[16/11] w-full overflow-hidden rounded-2xl bg-slate-100">
                  <Link
                    to="/sample-report"
                    aria-label="Open full illustrative sample report for 2017 BMW M3 Competition YN67 KXF"
                    className="block h-full w-full"
                  >
                    <img
                      src="/images/m3-inspection-bay.jpg"
                      alt="2017 Silverstone Blue BMW M3 Competition (F80) with UK registration YN67 KXF inside a bright daylight vehicle inspection bay"
                      className="h-full w-full object-cover"
                    />
                    <img
                      src="/images/m3-inspection-bay-damaged.jpg?v=2"
                      alt="Illustrative rollover reveal showing the same Silverstone Blue BMW M3 Competition with front-end collision damage"
                      aria-hidden={!revealDamage}
                      className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ease-out ${
                        revealDamage ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                  </Link>

                  {/* Subtle rollover hint / mobile toggle */}
                  <button
                    type="button"
                    onClick={() => setRevealDamage((v) => !v)}
                    className={`absolute bottom-3 right-3 z-10 inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold shadow-md backdrop-blur-md transition-colors ${
                      revealDamage
                        ? 'bg-rose-600/95 text-white'
                        : 'bg-slate-950/70 text-white hover:bg-slate-950/85'
                    }`}
                  >
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    <span className="hidden sm:inline">
                      {revealDamage
                        ? 'Illustrative salvage reveal'
                        : 'Hover to reveal hidden history'}
                    </span>
                    <span className="sm:hidden">
                      {revealDamage ? 'Show clean car' : 'Tap to reveal hidden damage'}
                    </span>
                  </button>
                </div>

                {/* Floating UI preview cards (clearly illustrative) */}
                <div
                  className={`animate-float-slow pointer-events-none absolute left-5 top-5 hidden items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 shadow-lg backdrop-blur-md transition-colors duration-300 sm:flex ${
                    revealDamage
                      ? 'border-rose-200 bg-rose-50/95'
                      : 'border-slate-100 bg-white/95'
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 items-center justify-center rounded-xl transition-colors duration-300 ${
                      revealDamage
                        ? 'bg-rose-100 text-rose-700'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {revealDamage ? (
                      <AlertTriangle className="h-4 w-4" />
                    ) : (
                      <ShieldCheck className="h-4 w-4" />
                    )}
                  </span>
                  <div>
                    <p
                      className={`text-[10px] font-bold uppercase tracking-wide ${
                        revealDamage ? 'text-rose-600' : 'text-slate-400'
                      }`}
                    >
                      {revealDamage ? 'SalvageGuide · Illustrative' : 'Experian · Sample'}
                    </p>
                    <p className="text-xs font-extrabold text-slate-900">
                      {revealDamage ? 'Spot hidden crash damage' : 'No issues recorded'}
                    </p>
                  </div>
                </div>

                <div className="animate-float-delayed pointer-events-none absolute right-5 top-16 hidden items-center gap-2.5 rounded-2xl border border-slate-100 bg-white/95 px-3.5 py-2.5 shadow-lg backdrop-blur-md sm:flex">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#EEF4FF] text-[#0057FF]">
                    <Gauge className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      DVSA · Sample
                    </p>
                    <p className="text-xs font-extrabold text-slate-900">46,820 mi consistent</p>
                  </div>
                </div>

                {/* Bottom overlay bar inside card */}
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#F4F7FC] px-4 py-3 lg:pl-20 xl:pl-24">
                  <div className="flex items-center gap-2.5">
                    <span className="uk-plate-font inline-flex items-center overflow-hidden rounded-md border border-slate-900/15 bg-[#FFD426] text-xs font-extrabold text-slate-950">
                      <span className="bg-[#0047AB] px-1 py-0.5 text-[8px] font-bold text-white">
                        UK
                      </span>
                      <span className="px-2 py-0.5">YN67 KXF</span>
                    </span>
                    <span className="text-xs font-bold text-slate-800">
                      2017 BMW M3 Comp · Retail £36,495
                    </span>
                  </div>
                  <Link
                    to="/sample-report"
                    className="text-xs font-bold text-[#0057FF] hover:underline"
                  >
                    Open sample →
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Deep-Ink Data Source Ribbon (sharp contrast beneath the blue hero) */}
      <section className="bg-[#0B162C] py-5 text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-3 px-4 sm:gap-4 sm:px-6 lg:px-8">
          <span className="mr-1 text-xs font-bold uppercase tracking-widest text-blue-100">
            Authorised UK sources:
          </span>
          {['DVLA', 'DVSA', 'Experian AutoCheck', 'SalvageGuide', 'Auto Trader'].map((name) => (
            <span
              key={name}
              className="rounded-full bg-white/15 px-3.5 py-1 text-xs font-extrabold tracking-tight text-white ring-1 ring-white/25 sm:text-sm"
            >
              {name}
            </span>
          ))}
        </div>
      </section>

      {/* 2. Flagship "How we work" 4-Step Visual Journey */}
      <HowWeWorkSection />

      {/* 3. Focused "What Every Full Check Covers" Bento Grid */}
      <section className="bg-[#F2F6FF] py-20 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <span className="inline-flex rounded-full bg-white px-3.5 py-1 text-xs font-extrabold uppercase tracking-wider text-[#0057FF] ring-1 ring-[#0057FF]/15">
              Everything in one place
            </span>
            <h2 className="mt-3 font-display text-3xl font-extrabold text-slate-950 sm:text-4xl">
              Six checks that take the guesswork out of buying used.
            </h2>
          </div>

          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {REPORT_CHECKS.map((item) => (
              <div
                key={item.title}
                className="flex flex-col justify-between rounded-3xl border border-slate-200/90 bg-white p-6 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-[#0057FF]/50 hover:shadow-lg"
              >
                <div>
                  <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0057FF] text-white shadow-xs shadow-[#0057FF]/25">
                    <item.icon className="h-6 w-6" />
                  </span>
                  <h3 className="mt-4 font-display text-xl font-extrabold text-slate-950">
                    {item.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{item.desc}</p>
                </div>
                <p className="mt-5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                  {item.source}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 4. Single Deep-Navy Contrast Anchor Band — Interactive Report Preview */}
      <section className="bg-[#0B162C] py-20 text-white sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
            <div className="max-w-xl">
              <p className="text-xs font-extrabold uppercase tracking-widest text-[#60A5FA]">
                Peek inside
              </p>
              <h2 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">
                Built to scan in seconds — not dig through jargon.
              </h2>
            </div>
            <Link
              to="/sample-report"
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-white/10 px-4 text-sm font-bold text-white transition-colors hover:bg-white/20"
            >
              <span>Open full sample report</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="mt-10 overflow-hidden rounded-3xl bg-white text-slate-900 shadow-2xl">
            {/* Top vehicle bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-[#F4F7FC] px-5 py-4 sm:px-7">
              <div className="flex items-center gap-3">
                <span className="uk-plate-font inline-flex items-center overflow-hidden rounded-lg border border-slate-900/15 bg-[#FFD426] text-xs font-extrabold text-slate-950">
                  <span className="bg-[#0047AB] px-1.5 py-1 text-[8px] font-bold text-white">
                    UK
                  </span>
                  <span className="px-2.5 py-1">YN67 KXF</span>
                </span>
                <div>
                  <p className="font-display text-sm font-extrabold text-slate-950">
                    2017 BMW M3 Competition (F80)
                  </p>
                  <p className="text-xs text-slate-500">
                    3.0 Petrol (2,979 cc) · Silverstone Blue · 46,820 mi
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-amber-100 px-3 py-1 text-[11px] font-bold text-amber-900">
                Illustrative sample · Not a live lookup
              </span>
            </div>

            {/* Pill tabs */}
            <div className="flex gap-1.5 overflow-x-auto border-b border-slate-100 px-5 py-3 no-scrollbar sm:px-7">
              {PREVIEW_TABS.map((tab) => {
                const active = previewTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPreviewTab(tab.id)}
                    className={`shrink-0 cursor-pointer rounded-xl px-4 py-2 text-sm font-bold transition-colors ${
                      active
                        ? 'bg-[#0057FF] text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Tab content */}
            <div className="p-5 sm:p-8">
              {previewTab === 'provenance' && (
                <div>
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-extrabold text-slate-950">
                      UK Provenance Check
                    </h3>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Verified supplier record · Experian AutoCheck
                    </span>
                  </div>
                  <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                      { label: 'Outstanding finance', value: 'None recorded', sub: 'HP / PCP / lease' },
                      { label: 'Stolen check', value: 'None recorded', sub: 'Police database' },
                      { label: 'MIAFTR write-off', value: 'None recorded', sub: 'Cat A / B / S / N' },
                      { label: 'Salvage / export', value: 'None recorded', sub: 'SalvageGuide & DVLA' },
                    ].map((cell) => (
                      <div
                        key={cell.label}
                        className="rounded-2xl border border-emerald-200/80 bg-emerald-50/50 p-4"
                      >
                        <p className="text-xs font-medium text-slate-500">{cell.label}</p>
                        <p className="mt-1.5 flex items-center gap-1.5 text-sm font-extrabold text-emerald-700">
                          <CheckCircle2 className="h-4 w-4 shrink-0" />
                          {cell.value}
                        </p>
                        <p className="mt-1 text-[11px] text-slate-500">{cell.sub}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {previewTab === 'mot' && (
                <div>
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-extrabold text-slate-950">
                      MOT &amp; Mileage Timeline
                    </h3>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Verified supplier record · DVSA
                    </span>
                  </div>
                  {/* Visual bar mileage progression */}
                  <div className="grid gap-4 rounded-2xl bg-[#F4F7FC] p-5 sm:grid-cols-3">
                    {[
                      {
                        year: '2024',
                        miles: '35,610 mi',
                        pct: '76%',
                        note: '1 minor: front brake pads wearing thin',
                      },
                      { year: '2025', miles: '41,290 mi', pct: '88%', note: 'Clean pass' },
                      {
                        year: '2026',
                        miles: '46,820 mi',
                        pct: '100%',
                        note: '1 advisory: nearside rear tyre worn',
                      },
                    ].map((m) => (
                      <div key={m.year} className="rounded-xl bg-white p-4 shadow-2xs">
                        <div className="flex items-center justify-between text-xs font-bold">
                          <span className="text-slate-500">Oct {m.year}</span>
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-800">
                            PASS
                          </span>
                        </div>
                        <p className="mt-2 font-display text-xl font-extrabold text-slate-950">
                          {m.miles}
                        </p>
                        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-[#0057FF]"
                            style={{ width: m.pct }}
                          />
                        </div>
                        <p className="mt-2 text-xs text-slate-500">{m.note}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {previewTab === 'valuation' && (
                <div>
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-extrabold text-slate-950">
                      Valuation Benchmarks
                    </h3>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Supplier estimate · Auto Trader via One Auto API
                    </span>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                      { label: 'Trade baseline', value: '£30,400', bar: 'bg-slate-400', w: '83%' },
                      { label: 'Part-exchange', value: '£31,250', bar: 'bg-slate-500', w: '86%' },
                      { label: 'Private sale', value: '£33,950', bar: 'bg-[#0057FF]', w: '93%' },
                      { label: 'Dealer retail', value: '£36,495', bar: 'bg-emerald-500', w: '100%' },
                    ].map((v) => (
                      <div key={v.label} className="rounded-2xl border border-slate-200 bg-[#F4F7FC] p-5">
                        <p className="text-xs font-semibold text-slate-500">{v.label}</p>
                        <p className="mt-1 font-display text-2xl font-extrabold text-slate-950 sm:text-3xl">
                          {v.value}
                        </p>
                        <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-white">
                          <div className={`h-full rounded-full ${v.bar}`} style={{ width: v.w }} />
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 text-xs text-slate-500">
                    Matched derivative: <strong>BMW M3 3.0 BiTurbo Competition Saloon 4dr Petrol DCT (450 ps)</strong> at 46,820 miles.
                  </p>
                </div>
              )}

              {previewTab === 'ai' && (
                <div>
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-extrabold text-slate-950">
                      Pre-Purchase AI Buying Brief
                    </h3>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF4FF] px-3 py-1 text-xs font-bold text-[#0057FF]">
                      <Sparkles className="h-3.5 w-3.5" />
                      AI analysis / estimate · Advisory only
                    </span>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="rounded-2xl border border-[#0057FF]/15 bg-[#F4F8FF] p-5">
                      <p className="text-xs font-extrabold uppercase tracking-wide text-[#0057FF]">
                        Top things to check on the day
                      </p>
                      <ul className="mt-3 space-y-2.5 text-sm text-slate-800">
                        <li>
                          • Verify Litchfield invoice for the 4-pin S55 crank hub capture plate and
                          check chargecooler core for coolant weeping.
                        </li>
                        <li>
                          • Inspect nearside rear 285/30 R20 Michelin PS4S inner shoulder wear
                          (Oct 2026 MOT advisory) &amp; Ohlins damper seals.
                        </li>
                        <li>
                          • Confirm DCT sump pan dryness and differential bush integrity following
                          Donington Park track sessions.
                        </li>
                      </ul>
                    </div>
                    <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5">
                      <p className="text-xs font-extrabold uppercase tracking-wide text-amber-800">
                        Ballpark UK garage allowances
                      </p>
                      <ul className="mt-3 space-y-2.5 text-sm text-slate-800">
                        <li>
                          • S55 crank hub / timing drive: £1,800 – £2,600{' '}
                          <span className="text-xs text-slate-600">
                            (excluded by default — verify Litchfield invoice)
                          </span>
                        </li>
                        <li>• Chargecooler core &amp; rear subframe bushes: £480 – £920</li>
                        <li>• Replacement nearside rear tyre allowance: ~£220</li>
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 5. Facts vs AI — Clean White Transparency Section */}
      <section className="bg-white py-20 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-xs font-extrabold uppercase tracking-widest text-[#0057FF]">
              Radical clarity
            </p>
            <h2 className="mt-2 font-display text-3xl font-extrabold text-slate-950 sm:text-4xl">
              Verified records. AI advice. Never blurred together.
            </h2>
          </div>

          <div className="mt-12 grid gap-6 md:grid-cols-2">
            <div className="rounded-3xl border border-slate-200 bg-[#F2F6FF]/60 p-7">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-800">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Verified supplier records
              </span>
              <h3 className="mt-4 font-display text-xl font-extrabold text-slate-950">
                Straight from official &amp; commercial feeds
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Tax, MOT history, mileage readings, finance agreements, stolen markers, write-offs,
                and salvage lots are pulled directly from DVLA, DVSA, and One Auto API partners —
                never rewritten by AI.
              </p>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-[#F2F6FF]/60 p-7">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF4FF] px-3 py-1 text-xs font-extrabold text-[#0057FF]">
                <Sparkles className="h-3.5 w-3.5" />
                AI analysis &amp; estimates
              </span>
              <h3 className="mt-4 font-display text-xl font-extrabold text-slate-950">
                Helpful guidance for the viewing itself
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Model-specific fault checklists, repair cost ranges, and negotiation notes are
                clearly flagged as advisory estimates to help you ask smarter questions — never a
                substitute for a physical inspection.
              </p>
            </div>
          </div>

          <div className="mt-5 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-950">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <p>
              <strong>Missing data is never shown as &ldquo;clear&rdquo;.</strong> If an upstream
              provider is temporarily unavailable, we show a clear amber notice — and Buyer Pass
              credits are only deducted once paid data comes back.
            </p>
          </div>
        </div>
      </section>

      {/* 6. Multi-Car Bundle Pricing (Check 1 / 2 / 3 cars + Trade Pro bar) */}
      <section id="pricing" className="bg-[#F2F6FF] py-20 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <MultiCarBundleSection />
        </div>
      </section>

      {/* 7. Vibrant Electric-Blue Companion Android App Banner */}
      <section className="bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-8 rounded-3xl bg-gradient-to-r from-[#0057FF] to-[#1D4ED8] p-8 text-white shadow-xl shadow-[#0057FF]/20 md:flex-row md:items-center md:p-12">
            <div className="max-w-xl">
              <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-bold text-white">
                <Smartphone className="h-3.5 w-3.5" />
                <span>Web + Companion Android App</span>
              </div>
              <h2 className="mt-4 font-display text-2xl font-extrabold sm:text-3xl">
                Shopping on a forecourt? Scan plates with your camera.
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-blue-100">
                Research on the web at home and switch seamlessly to our multi-plate scanner when
                you&apos;re standing in front of the car. One account syncs your credits, saved
                vehicles, and reports.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                to="/app"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[#FFD426] px-5 text-sm font-extrabold text-slate-950 transition-transform hover:-translate-y-0.5 hover:bg-[#ffdc4d]"
              >
                <span>Open scanner</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/account"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-white/30 bg-white/10 px-5 text-sm font-bold text-white hover:bg-white/20"
              >
                <FileText className="h-4 w-4" />
                <span>Saved reports</span>
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 8. Friendly FAQ */}
      <section className="bg-[#F2F6FF] py-20 sm:py-24">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
          <div className="text-center">
            <p className="text-xs font-extrabold uppercase tracking-widest text-[#0057FF]">FAQ</p>
            <h2 className="mt-2 font-display text-3xl font-extrabold text-slate-950 sm:text-4xl">
              Quick answers
            </h2>
          </div>

          <div className="mt-10 space-y-3">
            {FAQS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div
                  key={item.q}
                  className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-2xs"
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="flex w-full cursor-pointer items-center justify-between gap-4 px-5 py-4.5 text-left"
                  >
                    <span className="text-sm font-bold text-slate-950 sm:text-base">{item.q}</span>
                    <ChevronDown
                      className={`h-5 w-5 shrink-0 text-[#0057FF] transition-transform ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <p className="border-t border-slate-100 px-5 pb-5 pt-3.5 text-sm leading-relaxed text-slate-600">
                      {item.a}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 9. Vibrant Final CTA — "Use your intelligence" with Car AI Mascot */}
      <section className="bg-white py-20">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0057FF] via-[#0F62FE] to-[#2563EB] px-6 py-10 text-white shadow-2xl shadow-[#0057FF]/25 sm:px-10 sm:py-12 lg:px-12">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -left-16 -top-16 h-64 w-64 rounded-full bg-white/10 blur-3xl"
            />
            <div className="relative flex flex-col items-center gap-7 text-center md:flex-row md:items-center md:gap-10 md:text-left">
              <div className="shrink-0">
                <img
                  src="/images/car-ai-mascot.png"
                  alt="Car AI mascot encouraging smart vehicle checks"
                  className="h-32 w-32 object-contain drop-shadow-[0_14px_24px_rgba(7,17,32,0.38)] sm:h-40 sm:w-40 md:h-44 md:w-44"
                />
              </div>

              <div className="min-w-0 flex-1">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/15 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-white">
                  <Sparkles className="h-3 w-3 text-[#FFD426]" />
                  <span>Smart buyer advantage</span>
                </span>
                <h2 className="mt-3 font-display text-3xl font-extrabold leading-tight sm:text-4xl">
                  Use your <span className="text-[#FFD426]">intelligence</span> before you buy.
                </h2>
                <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-blue-100 sm:text-base">
                  Don&apos;t rely on guesswork or seller promises. Pop any UK registration below for
                  a free instant DVLA &amp; MOT check.
                </p>
                <div className="mt-6 max-w-xl text-left">
                  <VrmSearchBar
                    onSubmitVrm={handleSearch}
                    buttonLabel="Get free check"
                    placeholder="AB12 CDE"
                    variant="hero"
                    onDark
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </SiteLayout>
  );
};
