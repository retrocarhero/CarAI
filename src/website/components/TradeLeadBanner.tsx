import { useState, type FC, type FormEvent } from 'react';
import { ArrowRight, Building2, CheckCircle2, Loader2, Mail, X } from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';

export const TRADE_EMAIL = 'trade@carintelligence.co.uk';

interface TradeLeadBannerProps {
  id?: string;
}

export const TradeLeadBanner: FC<TradeLeadBannerProps> = ({ id }) => {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [monthlyVolume, setMonthlyVolume] = useState('25–75 checks / month');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetAndClose = () => {
    setOpen(false);
    setError(null);
    if (submitted) {
      setSubmitted(false);
      setName('');
      setEmail('');
      setCompany('');
      setNotes('');
    }
  };

  const buildMailtoHref = () => {
    const subject = encodeURIComponent(
      `Car AI Trade Enquiry${company.trim() ? ` — ${company.trim()}` : ''}`,
    );
    const body = encodeURIComponent(
      [
        `Name: ${name.trim()}`,
        `Email: ${email.trim()}`,
        `Business / Dealership: ${company.trim() || 'Not specified'}`,
        `Estimated volume: ${monthlyVolume}`,
        notes.trim() ? `\nNotes:\n${notes.trim()}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
    return `mailto:${TRADE_EMAIL}?subject=${subject}&body=${body}`;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanEmail = email.trim();
    if (!cleanName) {
      setError('Please enter your name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid work email address.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      if (!supabase) {
        throw new Error('offline');
      }
      const { error: dbErr } = await supabase.from('trade_enquiries').insert({
        name: cleanName.slice(0, 120),
        email: cleanEmail.slice(0, 200),
        company: company.trim() ? company.trim().slice(0, 160) : null,
        monthly_volume: monthlyVolume,
        notes: notes.trim() ? notes.trim().slice(0, 1000) : null,
        source_path: typeof window !== 'undefined' ? window.location.pathname : '/',
      });
      if (dbErr) throw dbErr;
      setSubmitted(true);
    } catch {
      setError(
        `We couldn't save the form right now — click the email button below to send directly to ${TRADE_EMAIL}.`,
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div
        id={id}
        className="flex flex-col items-start justify-between gap-4 rounded-2xl bg-[#0B162C] px-6 py-5 text-white sm:flex-row sm:items-center"
      >
        <div className="flex items-start gap-3.5">
          <span className="mt-0.5 hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-[#FFD426] sm:inline-flex">
            <Building2 className="h-5 w-5" />
          </span>
          <div>
            <p className="text-sm font-extrabold sm:text-base">
              Buying for trade, auctions, or a dealership?
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-300 sm:text-sm">
              Our dedicated trade platform is on the way. Register your interest for bulk pricing or
              email{' '}
              <a
                href={`mailto:${TRADE_EMAIL}?subject=${encodeURIComponent('Car AI Trade Enquiry')}`}
                className="font-bold text-[#FFD426] underline-offset-2 hover:underline"
              >
                {TRADE_EMAIL}
              </a>
              .
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[#FFD426] px-5 text-xs font-extrabold text-slate-950 transition-colors hover:bg-[#ffdc4d] sm:text-sm"
        >
          <span>Trade enquiry</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Trade & dealership enquiry"
          onClick={resetAndClose}
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#0B162C]/75 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md overflow-hidden rounded-3xl bg-white p-6 text-slate-900 shadow-2xl sm:p-7"
          >
            <button
              type="button"
              onClick={resetAndClose}
              aria-label="Close trade enquiry form"
              className="absolute right-4 top-4 inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>

            {submitted ? (
              <div className="py-6 text-center">
                <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
                  <CheckCircle2 className="h-6 w-6" />
                </span>
                <h3 className="mt-4 font-display text-xl font-extrabold text-slate-950">
                  Thanks — we&apos;ve got your details.
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  We&apos;ll be in touch with bulk pricing and early access to our dedicated Car AI
                  trade platform. Need to reach us sooner? Email{' '}
                  <a href={`mailto:${TRADE_EMAIL}`} className="font-bold text-[#0057FF] hover:underline">
                    {TRADE_EMAIL}
                  </a>
                  .
                </p>
                <button
                  type="button"
                  onClick={resetAndClose}
                  className="mt-6 inline-flex h-11 cursor-pointer items-center justify-center rounded-xl bg-[#0057FF] px-6 text-sm font-bold text-white hover:bg-[#0046D5]"
                >
                  Done
                </button>
              </div>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF4FF] px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-[#0057FF]">
                  <Building2 className="h-3.5 w-3.5" />
                  Trade &amp; Dealerships
                </span>
                <h3 className="mt-3 font-display text-2xl font-extrabold text-slate-950">
                  Request trade access
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Tell us roughly how many vehicles you check each month and we&apos;ll follow up
                  when our trade packages open — or email{' '}
                  <a href={`mailto:${TRADE_EMAIL}`} className="font-semibold text-[#0057FF] hover:underline">
                    {TRADE_EMAIL}
                  </a>
                  .
                </p>

                <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-3.5" noValidate>
                  <div>
                    <label className="block text-xs font-bold text-slate-700" htmlFor="trade-name">
                      Your name *
                    </label>
                    <input
                      id="trade-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Smith"
                      className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700" htmlFor="trade-email">
                      Work email *
                    </label>
                    <input
                      id="trade-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="alex@dealership.co.uk"
                      className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-bold text-slate-700" htmlFor="trade-company">
                        Business name
                      </label>
                      <input
                        id="trade-company"
                        type="text"
                        value={company}
                        onChange={(e) => setCompany(e.target.value)}
                        placeholder="Optional"
                        className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700" htmlFor="trade-volume">
                        Monthly volume
                      </label>
                      <select
                        id="trade-volume"
                        value={monthlyVolume}
                        onChange={(e) => setMonthlyVolume(e.target.value)}
                        className="mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                      >
                        <option>10–25 checks / month</option>
                        <option>25–75 checks / month</option>
                        <option>75–200 checks / month</option>
                        <option>200+ checks / month</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700" htmlFor="trade-notes">
                      What are you looking for?
                    </label>
                    <textarea
                      id="trade-notes"
                      rows={3}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g. auction sourcing, forecourt batch checks, bulk credits..."
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                    />
                  </div>

                  {error && (
                    <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                      <p>{error}</p>
                      <a
                        href={buildMailtoHref()}
                        className="inline-flex items-center gap-1.5 font-bold text-[#0057FF] hover:underline"
                      >
                        <Mail className="h-3.5 w-3.5" />
                        <span>Open in email app</span>
                      </a>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#0057FF] px-5 text-sm font-extrabold text-white shadow-sm shadow-[#0057FF]/25 hover:bg-[#0046D5] disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Sending…</span>
                      </>
                    ) : (
                      <>
                        <span>Send trade enquiry</span>
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
};
