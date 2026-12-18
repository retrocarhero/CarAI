import type { FC } from 'react';
import { ArrowRight } from 'lucide-react';
import { Link } from '../router';

/**
 * Minimal, bold geometric SVG illustrations for the 4-step "How we work" journey.
 * Focused strictly on Car AI's two palettes (electric blue + deep ink on cool ice)
 * with UK-plate yellow as the single signature accent.
 */
const GraphicEnterReg: FC = () => (
  <svg
    viewBox="0 0 280 148"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className="h-full w-full"
  >
    <rect width="280" height="148" rx="16" fill="#F2F6FF" />
    {/* Minimal bold search pill */}
    <rect x="34" y="42" width="212" height="64" rx="16" fill="#FFFFFF" stroke="#0B162C" strokeWidth="2.2" />
    {/* Crisp UK yellow plate */}
    <rect x="44" y="52" width="138" height="44" rx="8" fill="#FFD426" />
    <rect x="44" y="52" width="22" height="44" rx="8" fill="#0047AB" />
    <rect x="58" y="52" width="8" height="44" fill="#0047AB" />
    <text x="55" y="87" fill="#FFFFFF" fontSize="8" fontWeight="800" textAnchor="middle" fontFamily="system-ui, sans-serif">
      UK
    </text>
    <text x="124" y="80" fill="#0B162C" fontSize="18" fontWeight="900" letterSpacing="1.6" textAnchor="middle" fontFamily="ui-monospace, monospace">
      AB12 CDE
    </text>
    {/* Bold electric blue submit square */}
    <rect x="190" y="52" width="46" height="44" rx="10" fill="#0057FF" />
    <path d="M207 74H219M219 74L213.5 68.5M219 74L213.5 79.5" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const GraphicVerifySources: FC = () => (
  <svg
    viewBox="0 0 280 148"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className="h-full w-full"
  >
    <rect width="280" height="148" rx="16" fill="#F2F6FF" />
    {/* Clean orbital ring */}
    <circle cx="140" cy="74" r="48" stroke="#CBD5E1" strokeWidth="2" strokeDasharray="5 5" />
    {/* Minimal spoke lines */}
    <line x1="140" y1="74" x2="74" y2="42" stroke="#0057FF" strokeWidth="2" />
    <line x1="140" y1="74" x2="206" y2="42" stroke="#0057FF" strokeWidth="2" />
    <line x1="140" y1="74" x2="74" y2="106" stroke="#0057FF" strokeWidth="2" />
    <line x1="140" y1="74" x2="206" y2="106" stroke="#0057FF" strokeWidth="2" />
    {/* 4 minimal register nodes */}
    {[
      { cx: 74, cy: 42 },
      { cx: 206, cy: 42 },
      { cx: 74, cy: 106 },
      { cx: 206, cy: 106 },
    ].map((pt, i) => (
      <g key={i}>
        <circle cx={pt.cx} cy={pt.cy} r="13" fill="#FFFFFF" stroke="#0B162C" strokeWidth="2.2" />
        <circle cx={pt.cx} cy={pt.cy} r="4.5" fill={i === 1 ? '#FFD426' : '#0057FF'} />
      </g>
    ))}
    {/* Central bold shield badge */}
    <rect x="112" y="46" width="56" height="56" rx="18" fill="#0B162C" />
    <path
      d="M140 57L155 63.2V74.5C155 83.6 148.6 90.6 140 93C131.4 90.6 125 83.6 125 74.5V63.2L140 57Z"
      fill="#0057FF"
    />
    <path d="M133.5 75L138 79.5L147 70" stroke="#FFD426" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const GraphicAiWebSearch: FC = () => (
  <svg
    viewBox="0 0 280 148"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className="h-full w-full"
  >
    <rect width="280" height="148" rx="16" fill="#F2F6FF" />
    {/* Back offset card */}
    <rect x="54" y="24" width="144" height="84" rx="14" fill="#DBEAFE" />
    {/* Front minimal browser card */}
    <rect x="44" y="34" width="150" height="86" rx="14" fill="#FFFFFF" stroke="#0B162C" strokeWidth="2.2" />
    <circle cx="59" cy="48" r="3" fill="#0B162C" />
    <circle cx="70" cy="48" r="3" fill="#CBD5E1" />
    <line x1="44" y1="59" x2="194" y2="59" stroke="#E2E8F0" strokeWidth="1.8" />
    {/* Clean content bars */}
    <rect x="58" y="72" width="76" height="8" rx="4" fill="#0B162C" />
    <rect x="58" y="88" width="56" height="7" rx="3.5" fill="#CBD5E1" />
    <rect x="58" y="102" width="44" height="7" rx="3.5" fill="#CBD5E1" />
    {/* Bold electric blue magnifier lens scanning a yellow plate bar */}
    <circle cx="192" cy="82" r="30" fill="#0057FF" />
    <circle cx="192" cy="82" r="22" fill="#FFFFFF" />
    <rect x="176" y="75" width="32" height="14" rx="3.5" fill="#FFD426" stroke="#0B162C" strokeWidth="1.6" />
    <line x1="214" y1="104" x2="232" y2="122" stroke="#0B162C" strokeWidth="8" strokeLinecap="round" />
    {/* Crisp 4-point spark */}
    <path d="M226 36L228.8 43.2L236 46L228.8 48.8L226 56L223.2 48.8L216 46L223.2 43.2L226 36Z" fill="#0057FF" />
  </svg>
);

const GraphicSmartAdvice: FC = () => (
  <svg
    viewBox="0 0 280 148"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className="h-full w-full"
  >
    <rect width="280" height="148" rx="16" fill="#F2F6FF" />
    {/* Bold minimal report sheet */}
    <rect x="46" y="22" width="188" height="104" rx="16" fill="#FFFFFF" stroke="#0B162C" strokeWidth="2.2" />
    {/* Top accent header */}
    <rect x="62" y="38" width="84" height="18" rx="9" fill="#0057FF" />
    <rect x="190" y="38" width="28" height="18" rx="9" fill="#FFD426" />
    {/* Clean 3-row checklist */}
    {[72, 90, 108].map((y, idx) => (
      <g key={y}>
        <circle cx="69" cy={y} r="6" fill={idx === 2 ? '#FFD426' : '#0B162C'} />
        {idx < 2 && (
          <path d={`M66.2 ${y}L68.1 ${y + 2}L72 ${y - 2}`} stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        )}
        <rect x="84" y={y - 4} width={idx === 0 ? 116 : idx === 1 ? 94 : 128} height="8" rx="4" fill={idx === 0 ? '#0B162C' : '#CBD5E1'} />
      </g>
    ))}
  </svg>
);

const STEPS = [
  {
    number: '01',
    title: 'Enter the reg',
    body: 'Type any UK number plate into our search bar or snap it in the scanner. No account wall — you get the free DVLA and MOT basics straight away.',
    graphic: GraphicEnterReg,
  },
  {
    number: '02',
    title: 'Verify official records',
    body: 'We cross-check official UK registers and trusted commercial feeds — DVLA, DVSA, finance, stolen, write-off, salvage auctions, and valuations — with every verified fact clearly labelled.',
    graphic: GraphicVerifySources,
  },
  {
    number: '03',
    title: 'Search the web with smart AI',
    body: 'Our AI search technology sweeps across hundreds of indexed UK web sources — classifieds, auction archives, forums, and photos — matching plates to surface past adverts and sightings.',
    graphic: GraphicAiWebSearch,
  },
  {
    number: '04',
    title: 'Clear facts & smart AI advice',
    body: 'Everything lands in one easy-to-scan report: verified history, valuation context, estimated UK repair ranges, and plain-English AI advice to help guide your decision.',
    graphic: GraphicSmartAdvice,
  },
];

export const HowWeWorkSection: FC = () => {
  return (
    <section id="how-we-work" className="bg-white py-20 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col items-start justify-between gap-5 md:flex-row md:items-end">
          <div className="max-w-2xl">
            <span className="inline-flex items-center rounded-full bg-[#EEF4FF] px-3.5 py-1 text-xs font-extrabold uppercase tracking-wider text-[#0057FF]">
              How we work
            </span>
            <h2 className="mt-3 font-display text-3xl font-extrabold text-slate-950 sm:text-4xl lg:text-[42px]">
              From number plate to confident decision.
            </h2>
          </div>
          <Link
            to="/check"
            className="inline-flex h-12 shrink-0 items-center gap-2 rounded-xl bg-[#0057FF] px-5 text-sm font-bold text-white shadow-sm shadow-[#0057FF]/25 transition-colors hover:bg-[#0046D5]"
          >
            <span>Try a free check</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="mt-12 grid gap-6 md:grid-cols-2">
          {STEPS.map((step) => {
            const Graphic = step.graphic;
            return (
              <div
                key={step.number}
                className="group flex flex-col rounded-3xl border border-slate-200 bg-white p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#0057FF]/50 hover:shadow-lg sm:p-6"
              >
                <div className="aspect-[280/148] w-full overflow-hidden rounded-2xl">
                  <Graphic />
                </div>

                <div className="mt-5 flex items-start gap-3.5">
                  <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0B162C] font-mono text-xs font-extrabold text-[#FFD426]">
                    {step.number}
                  </span>
                  <div>
                    <h3 className="font-display text-xl font-extrabold text-slate-950">
                      {step.title}
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{step.body}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
