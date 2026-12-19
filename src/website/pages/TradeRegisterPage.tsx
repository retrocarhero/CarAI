import { useEffect, useState, type FC, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Lock,
  MailCheck,
  Search,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabaseClient';
import { invokeTradeFunction, type BusinessStructure } from '../../lib/tradeCatalog';
import type { AffiliateAttribution } from '../../lib/affiliate';
import { SiteLayout } from '../components/SiteLayout';
import { AuthModal } from '../components/AuthModal';
import { Link, usePageMeta, useRouter } from '../router';

interface CompaniesHousePreview {
  checked: boolean;
  found: boolean;
  reason?: string;
  data?: {
    company_name?: string;
    company_status?: string;
    sic_codes?: string[];
  };
}

interface RegisterResponse {
  success: boolean;
  alreadyExists?: boolean;
  emailVerified?: boolean;
  createdNewAccount?: boolean;
  needsEmailConfirmation?: boolean;
  session?: { access_token: string; refresh_token: string } | null;
  note?: string;
}

export const TradeRegisterPage: FC<{ affiliate?: AffiliateAttribution | null }> = ({
  affiliate = null,
}) => {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const [authOpen, setAuthOpen] = useState(false);
  const [authContextMsg, setAuthContextMsg] = useState(
    'Already have a Car AI account? Sign in to link your dealership application.',
  );

  const [legalName, setLegalName] = useState('');
  const [tradingName, setTradingName] = useState('');
  const [businessStructure, setBusinessStructure] = useState<BusinessStructure>('limited_company');
  const [companyNumber, setCompanyNumber] = useState('');
  const [vatNumber, setVatNumber] = useState('');
  const [tradingAddress, setTradingAddress] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [businessEmail, setBusinessEmail] = useState(user?.email ?? '');
  const [businessPhone, setBusinessPhone] = useState('');
  const [stockListingUrl, setStockListingUrl] = useState('');
  const [supportingEvidenceNotes, setSupportingEvidenceNotes] = useState('');
  const [applicantName, setApplicantName] = useState('');
  const [applicantRole, setApplicantRole] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authorityConfirmed, setAuthorityConfirmed] = useState(false);

  const [chLoading, setChLoading] = useState(false);
  const [chPreview, setChPreview] = useState<CompaniesHousePreview | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedConfirmation, setSubmittedConfirmation] = useState<{
    email: string;
    businessName: string;
  } | null>(null);
  const [resendState, setResendState] = useState<'idle' | 'sending' | 'sent' | 'err'>('idle');

  usePageMeta({
    title: 'Dealer Registration — Car AI for Trade',
    description: 'Apply for a verified Car AI motor trade account in one step.',
    canonicalPath: '/trade/register',
    noIndex: true,
  });

  useEffect(() => {
    if (user?.email && !businessEmail.trim()) {
      setBusinessEmail(user.email);
    }
  }, [user?.email, businessEmail]);

  const handleLookupCompany = async () => {
    if (!companyNumber.trim()) return;
    setChLoading(true);
    setChPreview(null);
    setError(null);
    try {
      const res = await invokeTradeFunction<{
        success: boolean;
        companiesHouse: CompaniesHousePreview;
      }>('trade-register', { action: 'lookup_company', companyNumber });
      setChPreview(res.companiesHouse);
      if (res.companiesHouse.found && res.companiesHouse.data?.company_name && !legalName.trim()) {
        setLegalName(res.companiesHouse.data.company_name);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Companies House lookup failed.');
    } finally {
      setChLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (!submittedConfirmation || !supabase) return;
    setResendState('sending');
    try {
      const { error: resendErr } = await supabase.auth.resend({
        type: 'signup',
        email: submittedConfirmation.email,
        options: {
          emailRedirectTo: `${window.location.origin}/trade/dashboard?verified=1`,
        },
      });
      setResendState(resendErr ? 'err' : 'sent');
    } catch {
      setResendState('err');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!user && password.length < 8) {
      setError('Choose a password of at least 8 characters to create your trade login.');
      return;
    }

    setSubmitting(true);
    try {
      const resolvedEmail = (businessEmail || user?.email || '').trim().toLowerCase();
      const res = await invokeTradeFunction<RegisterResponse>('trade-register', {
        action: 'register',
        password: user ? undefined : password,
        legalName,
        tradingName,
        businessStructure,
        companyNumber: businessStructure === 'sole_trader' ? '' : companyNumber,
        vatNumber,
        tradingAddress,
        websiteUrl,
        businessEmail: resolvedEmail,
        businessPhone,
        stockListingUrl,
        supportingEvidenceNotes,
        applicantName,
        applicantRole,
        authorityConfirmed,
      });

      if (res.session && supabase) {
        await supabase.auth.setSession({
          access_token: res.session.access_token,
          refresh_token: res.session.refresh_token,
        });
        navigate('/trade/dashboard?submitted=1');
        return;
      }

      if (res.needsEmailConfirmation) {
        setSubmittedConfirmation({
          email: resolvedEmail,
          businessName: tradingName.trim() || legalName.trim(),
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      navigate('/trade/dashboard?submitted=1');
    } catch (err) {
      const typed = err as Error & { code?: string };
      if (typed.code === 'ACCOUNT_EXISTS') {
        setAuthContextMsg(
          'An account already exists for this business email. Sign in below to submit your application — all details you entered are preserved.',
        );
        setAuthOpen(true);
      }
      setError(typed.message || 'Could not submit application.');
    } finally {
      setSubmitting(false);
    }
  };

  const isSoleTrader = businessStructure === 'sole_trader';

  if (submittedConfirmation) {
    return (
      <SiteLayout affiliateNotice={affiliate}>
        <div className="bg-[#F2F6FF] py-14 sm:py-20">
          <div className="mx-auto max-w-2xl px-4 sm:px-6 lg:px-8">
            <div className="rounded-3xl border border-emerald-200 bg-white p-7 shadow-xs sm:p-10">
              <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
                <MailCheck className="h-6 w-6" />
              </div>
              <h1 className="mt-4 font-display text-3xl font-extrabold text-slate-950">
                Trade application received
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                We’ve saved the application for{' '}
                <strong className="text-slate-950">{submittedConfirmation.businessName}</strong> and
                created your Car AI trade login.
              </p>

              <div className="mt-6 rounded-2xl border border-[#0057FF]/20 bg-[#EEF4FF] p-5 text-sm text-slate-900">
                <p className="font-bold text-[#0057FF]">One final step — confirm your email</p>
                <p className="mt-1.5 leading-relaxed text-slate-700">
                  We’ve sent a verification link to{' '}
                  <strong className="text-slate-950">{submittedConfirmation.email}</strong>. Click
                  that link to confirm ownership of your business email and move your application
                  straight into priority manual review.
                </p>
                <p className="mt-2 text-xs text-slate-600">
                  Your form details are already saved — you will not need to re-enter anything.
                </p>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Link
                  to="/trade/dashboard"
                  className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#0057FF] px-5 text-sm font-bold text-white hover:bg-[#0046D5]"
                >
                  <span>Go to dealer portal</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <button
                  type="button"
                  disabled={resendState === 'sending' || resendState === 'sent'}
                  onClick={() => void handleResendVerification()}
                  className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                >
                  {resendState === 'sending'
                    ? 'Resending…'
                    : resendState === 'sent'
                      ? 'Verification email resent'
                      : 'Resend verification email'}
                </button>
              </div>
              {resendState === 'err' && (
                <p className="mt-2 text-xs text-rose-700">
                  Could not resend right now — please check your spam folder or try again in a
                  minute.
                </p>
              )}
            </div>
          </div>
        </div>
      </SiteLayout>
    );
  }

  return (
    <SiteLayout affiliateNotice={affiliate}>
      <div className="bg-[#F2F6FF] py-12 sm:py-16">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              to="/trade"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0057FF] hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Car AI for Dealers</span>
            </Link>

            {user ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Signed in as {user.email}</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAuthContextMsg(
                    'Already have a Car AI account? Sign in to attach your dealership application.',
                  );
                  setAuthOpen(true);
                }}
                className="cursor-pointer text-xs font-semibold text-slate-600 hover:text-[#0057FF]"
              >
                Already have a Car AI account? <span className="font-bold underline">Sign in</span>
              </button>
            )}
          </div>

          <div className="mt-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs sm:p-10">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF4FF] px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-[#0057FF]">
              <Building2 className="h-3.5 w-3.5" />
              One-step trade application
            </span>
            <h1 className="mt-3 font-display text-3xl font-extrabold text-slate-950">
              Apply for a Car AI trade account
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              Complete the form below — we’ll create your trade portal login and submit your
              application in one step. Every dealership is verified manually before trade pricing is
              unlocked.
            </p>

            <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-slate-200 bg-[#F2F6FF]/70 px-4 py-3 text-xs text-slate-700">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0057FF]" />
              <span>
                <strong>Sole traders welcome:</strong> limited company registration and VAT numbers
                are optional. Simply provide a link to your public vehicle stock or website and any
                helpful business details.
              </span>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="mt-7 space-y-6" noValidate>
              {/* Business Structure & Companies House */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700" htmlFor="tr-struct">
                    Business structure *
                  </label>
                  <select
                    id="tr-struct"
                    value={businessStructure}
                    onChange={(e) => setBusinessStructure(e.target.value as BusinessStructure)}
                    className="mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                  >
                    <option value="limited_company">Limited Company (Ltd / PLC)</option>
                    <option value="llp">Limited Liability Partnership (LLP)</option>
                    <option value="partnership">Partnership</option>
                    <option value="sole_trader">Sole Trader</option>
                    <option value="other">Other motor trade business</option>
                  </select>
                </div>

                {!isSoleTrader && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700" htmlFor="tr-chnum">
                      Company registration number
                    </label>
                    <div className="mt-1 flex gap-2">
                      <input
                        id="tr-chnum"
                        type="text"
                        value={companyNumber}
                        onChange={(e) => setCompanyNumber(e.target.value.toUpperCase())}
                        placeholder="e.g. 12345678"
                        className="h-11 flex-1 rounded-xl border border-slate-300 px-3 text-sm font-mono uppercase focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                      />
                      <button
                        type="button"
                        disabled={chLoading || !companyNumber.trim()}
                        onClick={() => void handleLookupCompany()}
                        className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[#0B162C] px-3.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        {chLoading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Search className="h-3.5 w-3.5" />
                        )}
                        <span>Check</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {chPreview && (
                <div
                  className={`rounded-2xl border px-4 py-3 text-xs ${
                    chPreview.found
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                      : 'border-amber-200 bg-amber-50 text-amber-950'
                  }`}
                >
                  {chPreview.found && chPreview.data ? (
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      <div>
                        <strong>Companies House match:</strong> {chPreview.data.company_name} ·
                        Status: <strong className="uppercase">{chPreview.data.company_status}</strong>
                        {chPreview.data.sic_codes?.length
                          ? ` · SIC: ${chPreview.data.sic_codes.join(', ')}`
                          : ''}
                        <span className="block text-[11px] text-emerald-800">
                          Note: matching a company record does not automatically approve an account.
                        </span>
                      </div>
                    </div>
                  ) : (
                    <span>{chPreview.reason || 'Could not verify with Companies House.'}</span>
                  )}
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700" htmlFor="tr-legal">
                    {isSoleTrader ? 'Full legal name *' : 'Legal business name *'}
                  </label>
                  <input
                    id="tr-legal"
                    type="text"
                    required
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    placeholder={isSoleTrader ? 'Jordan Taylor' : 'Taylor Motors Ltd'}
                    className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700" htmlFor="tr-trading">
                    Trading name (if different)
                  </label>
                  <input
                    id="tr-trading"
                    type="text"
                    value={tradingName}
                    onChange={(e) => setTradingName(e.target.value)}
                    placeholder="Optional"
                    className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700" htmlFor="tr-addr">
                  Trading address *
                </label>
                <input
                  id="tr-addr"
                  type="text"
                  required
                  value={tradingAddress}
                  onChange={(e) => setTradingAddress(e.target.value)}
                  placeholder="Unit 4, High Street, Leeds, LS1 1AA"
                  className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700" htmlFor="tr-email">
                    Business email *
                  </label>
                  <input
                    id="tr-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={businessEmail}
                    onChange={(e) => setBusinessEmail(e.target.value)}
                    placeholder="buying@dealer.co.uk"
                    className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700" htmlFor="tr-phone">
                    Business telephone *
                  </label>
                  <input
                    id="tr-phone"
                    type="tel"
                    required
                    value={businessPhone}
                    onChange={(e) => setBusinessPhone(e.target.value)}
                    placeholder="0113 000 0000"
                    className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700" htmlFor="tr-vat">
                    VAT number (optional)
                  </label>
                  <input
                    id="tr-vat"
                    type="text"
                    value={vatNumber}
                    onChange={(e) => setVatNumber(e.target.value.toUpperCase())}
                    placeholder="GB123456789"
                    className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm font-mono uppercase focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700" htmlFor="tr-web">
                    Business website
                  </label>
                  <input
                    id="tr-web"
                    type="url"
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                    placeholder="https://www.taylormotors.co.uk"
                    className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700" htmlFor="tr-stock">
                    Public stock / advert link {isSoleTrader ? '(recommended) *' : ''}
                  </label>
                  <input
                    id="tr-stock"
                    type="url"
                    value={stockListingUrl}
                    onChange={(e) => setStockListingUrl(e.target.value)}
                    placeholder="Auto Trader, eBay, PistonHeads, or Facebook page"
                    className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700" htmlFor="tr-notes">
                  Supporting evidence / notes (especially for sole traders)
                </label>
                <textarea
                  id="tr-notes"
                  rows={3}
                  value={supportingEvidenceNotes}
                  onChange={(e) => setSupportingEvidenceNotes(e.target.value)}
                  placeholder="Share motor trade insurance details, auction membership (e.g. BCA/Manheim), or anything else confirming active UK vehicle trading."
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                />
              </div>

              <div className="grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700" htmlFor="tr-aname">
                    Applicant full name *
                  </label>
                  <input
                    id="tr-aname"
                    type="text"
                    required
                    value={applicantName}
                    onChange={(e) => setApplicantName(e.target.value)}
                    placeholder="Alex Smith"
                    className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700" htmlFor="tr-arole">
                    Role / job title *
                  </label>
                  <input
                    id="tr-arole"
                    type="text"
                    required
                    value={applicantRole}
                    onChange={(e) => setApplicantRole(e.target.value)}
                    placeholder="Director / Head Buyer / Owner"
                    className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3.5 text-sm focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                  />
                </div>
              </div>

              {/* Single-step trade login creation (hidden if already signed in) */}
              {!user && (
                <div className="rounded-2xl border border-[#0057FF]/20 bg-[#F4F7FC] p-4 sm:p-5">
                  <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#0057FF]">
                    <Lock className="h-3.5 w-3.5" />
                    <span>Your trade portal login</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    We’ll create your Car AI login automatically using{' '}
                    <strong className="text-slate-900">
                      {businessEmail.trim() || 'your business email above'}
                    </strong>{' '}
                    so you can track approval and access your dealer dashboard.
                  </p>
                  <div className="mt-3">
                    <label className="block text-xs font-bold text-slate-700" htmlFor="tr-pass">
                      Choose a password *
                    </label>
                    <div className="relative mt-1">
                      <input
                        id="tr-pass"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="At least 8 characters"
                        className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-3.5 pr-11 text-sm focus:border-[#0057FF] focus:outline-none focus:ring-2 focus:ring-[#0057FF]/20"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-slate-200 bg-[#F2F6FF]/50 p-4 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={authorityConfirmed}
                  onChange={(e) => setAuthorityConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0057FF] focus:ring-[#0057FF]"
                />
                <span>
                  I confirm that the details above are accurate, I am authorised to act on behalf of
                  this business, and I understand Car AI reports are for internal motor trade
                  appraisal only.
                </span>
              </label>

              {error && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex h-13 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#0057FF] px-6 text-sm font-extrabold text-white shadow-md shadow-[#0057FF]/25 hover:bg-[#0046D5] disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>
                      {user ? 'Submitting application…' : 'Creating trade account & applying…'}
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      {user ? 'Submit trade application' : 'Create trade account & apply'}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      </div>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        contextMessage={authContextMsg}
      />
    </SiteLayout>
  );
};
