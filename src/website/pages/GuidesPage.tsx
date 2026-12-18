import type { FC } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import type { AffiliateAttribution } from '../../lib/affiliate';
import { SiteLayout } from '../components/SiteLayout';
import { VrmSearchBar } from '../components/VrmSearchBar';
import { Link, usePageMeta, useRouter } from '../router';

export interface GuideArticle {
  slug: string;
  category: string;
  title: string;
  summary: string;
  readTime: string;
  sections: Array<{ heading: string; paragraphs: string[] }>;
}

export const GUIDES: GuideArticle[] = [
  {
    slug: 'how-to-read-uk-mot-history',
    category: 'MOT & Mileage',
    title: 'How to read UK MOT history before viewing a used car',
    summary:
      'What pass/fail patterns, recurring corrosion advisories, and mileage gaps actually tell you about how a vehicle has been maintained.',
    readTime: '4 min read',
    sections: [
      {
        heading: 'Look at the pattern across years, not just the latest pass',
        paragraphs: [
          'A fresh 12-month MOT confirms only that the vehicle met minimum roadworthiness standards on the day of the test. Looking back across three to six consecutive tests reveals how the car has been owned and maintained.',
          'When the same brake, suspension bush, or tyre advisory reappears across multiple consecutive years, it often indicates deferred routine maintenance rather than proactive care.',
        ],
      },
      {
        heading: 'Pay close attention to structural corrosion notes',
        paragraphs: [
          'Surface rust on subframes or suspension arms is common on older UK vehicles due to winter road salt. However, advisories mentioning prescribed areas, sills, chassis rails, or brake pipes — especially when progressing from minor to major — deserve a thorough physical underside inspection before making an offer.',
        ],
      },
      {
        heading: 'Check odometer progression and unit consistency',
        paragraphs: [
          'Compare recorded odometer readings chronologically. A sudden drop between tests can indicate either odometer tampering (clocking), a replacement instrument cluster, or a clerical entry error by the testing station (such as kilometres entered as miles). Always cross-check against stamped service invoices and ask for documented proof of any cluster replacement.',
        ],
      },
    ],
  },
  {
    slug: 'outstanding-finance-and-write-off-categories',
    category: 'Provenance',
    title: 'Outstanding finance and Cat S / Cat N write-off categories explained',
    summary:
      'Understanding UK vehicle finance agreements (HP, PCP, lease) and the practical difference between Category A, B, S, and N insurance total losses.',
    readTime: '5 min read',
    sections: [
      {
        heading: 'Why outstanding finance matters legally',
        paragraphs: [
          'Under standard UK Hire Purchase (HP), Conditional Sale, and PCP agreements, legal title to the vehicle stays with the finance lender until the final balance is settled in full. Buying a vehicle with an active agreement without verifying settlement directly with the lender risks repossession.',
          'Always check for active finance agreements against the registration and confirm the settlement figure and clearance letter directly with the named finance company rather than relying solely on a verbal assurance.',
        ],
      },
      {
        heading: 'UK insurance write-off categories (MIAFTR)',
        paragraphs: [
          'Category A (Scrap): the entire vehicle must be crushed and no parts may be reused. Category B (Break): the body shell must be crushed, though undamaged parts may be salvaged.',
          'Category S (Structural): the vehicle suffered structural damage to the frame or chassis but is repairable. Category N (Non-structural): the vehicle suffered non-structural damage — such as cosmetic panels, electronics, or safety-related bolt-on parts — and was deemed uneconomical for the insurer to repair.',
        ],
      },
      {
        heading: 'What to check on a repaired Cat S or Cat N car',
        paragraphs: [
          'A recorded write-off is not automatically unsafe, but it affects resale value, insurance premiums, and future trade-in demand. Where salvage auction photographs exist, comparing pre-repair damage against the finished car and checking repair invoices and geometry alignment reports helps verify the standard of repair.',
        ],
      },
    ],
  },
  {
    slug: 'used-car-viewing-checklist-uk',
    category: 'Buying Guide',
    title: 'A practical UK used car viewing checklist',
    summary:
      'A structured order of checks covering cold start, bodywork, interior electronics, paperwork, and the test drive.',
    readTime: '4 min read',
    sections: [
      {
        heading: '1. Before you arrive',
        paragraphs: [
          'Run a registration check to confirm DVLA specification, MOT history, tax status, and — where appropriate — finance, stolen, write-off, and salvage records. Ask the seller to leave the engine cold before you arrive so you can observe a genuine cold start.',
        ],
      },
      {
        heading: '2. Identity and paperwork',
        paragraphs: [
          'Match the 17-character VIN stamped on the vehicle (windscreen corner and chassis/door-pillar plate) against the V5C logbook and your vehicle report. Check the V5C issue date, confirm the seller is entitled to sell the car, and verify service invoices match the recorded mileage timeline.',
        ],
      },
      {
        heading: '3. Cold start, bodywork and underside',
        paragraphs: [
          'Inspect panel gaps and paint finish in natural daylight. Look under the bonnet and beneath the car for fresh fluid leaks, coolant residue, or corrosion around sills and subframes. On cold start, listen for unusual timing chain rattle, belt squeal, or excessive exhaust smoke, and verify all dashboard warning lights illuminate and extinguish normally.',
        ],
      },
      {
        heading: '4. Test drive',
        paragraphs: [
          'Confirm you are legally insured before driving. Test the clutch bite point, smooth gear changes through every ratio, straight-line braking without vibration or pull, suspension noise over uneven surfaces, and steady operating temperature once warmed through.',
        ],
      },
    ],
  },
];

export const GuidesPage: FC<{ slug?: string; affiliate?: AffiliateAttribution | null }> = ({
  slug,
  affiliate = null,
}) => {
  const { navigate } = useRouter();
  const article = slug ? GUIDES.find((g) => g.slug === slug) : undefined;

  usePageMeta({
    title: article ? `${article.title} — Car AI Guides` : 'UK Car Buying Guides — Car AI',
    description: article
      ? article.summary
      : 'Practical, factual guides on reading UK MOT history, checking outstanding finance, understanding Cat S and Cat N categories, and inspecting a used car.',
    canonicalPath: article ? `/guides/${article.slug}` : '/guides',
  });

  if (article) {
    return (
      <SiteLayout affiliateNotice={affiliate}>
        <article className="mx-auto max-w-3xl px-4 py-14 sm:px-6 lg:py-20">
          <Link
            to="/guides"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>All buying guides</span>
          </Link>

          <p className="mt-6 text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">
            {article.category} · {article.readTime}
          </p>
          <h1 className="mt-2 font-display text-3xl font-extrabold leading-tight text-[#071120] sm:text-4xl">
            {article.title}
          </h1>
          <p className="mt-4 text-base leading-relaxed text-slate-600">{article.summary}</p>

          <div className="mt-10 space-y-8 border-t border-[#DCE3EE] pt-8">
            {article.sections.map((sec) => (
              <section key={sec.heading}>
                <h2 className="font-display text-xl font-bold text-[#071120]">{sec.heading}</h2>
                <div className="mt-3 space-y-3 text-sm leading-relaxed text-slate-700 sm:text-[15px]">
                  {sec.paragraphs.map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </div>
              </section>
            ))}
          </div>

          <div className="mt-12 rounded-xl border border-[#DCE3EE] bg-white p-6 sm:p-8">
            <h3 className="font-display text-lg font-bold text-[#071120]">
              Check a UK registration before you travel
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Start with a free initial DVLA and DVSA MOT check — no account required.
            </p>
            <div className="mt-4">
              <VrmSearchBar
                variant="light"
                onSubmitVrm={(vrm) => navigate(`/check/${encodeURIComponent(vrm)}`)}
              />
            </div>
          </div>
        </article>
      </SiteLayout>
    );
  }

  return (
    <SiteLayout affiliateNotice={affiliate}>
      <section className="mx-auto max-w-5xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-700">Resources</p>
        <h1 className="mt-2 font-display text-3xl font-extrabold text-[#071120] sm:text-5xl">
          UK car buying &amp; history guides.
        </h1>
        <p className="mt-3 max-w-2xl text-base text-slate-600">
          Practical reference guides covering MOT history, provenance categories, and physical
          vehicle inspections.
        </p>

        <div className="mt-12 grid gap-6 md:grid-cols-3">
          {GUIDES.map((g) => (
            <Link
              key={g.slug}
              to={`/guides/${g.slug}`}
              className="group flex flex-col justify-between rounded-xl border border-[#DCE3EE] bg-white p-6 transition-colors hover:border-[#071120]"
            >
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {g.category} · {g.readTime}
                </p>
                <h2 className="mt-3 font-display text-lg font-bold text-[#071120] group-hover:text-blue-700">
                  {g.title}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{g.summary}</p>
              </div>
              <span className="mt-6 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
                <span>Read guide</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </Link>
          ))}
        </div>
      </section>
    </SiteLayout>
  );
};
