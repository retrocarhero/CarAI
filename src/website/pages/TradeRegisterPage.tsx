import { useState, type FC, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Info,
  Loader2,
  Search,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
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

export const TradeRegisterPage: FC<{ affiliate?: AffiliateAttribution | null }> = ({
  affiliate = null,
}) => {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const [authOpen, setAuthOpen] = useState(false);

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
  const [authorityConfirmed, setAuthorityConfirmed] = useState(false);

  const [chLoading, setChLoading] = useState(false);
  const [chPreview, setChPreview] = useState<CompaniesHousePreview | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  usePageMeta({
    title: 'Dealer Registration — Car AI for Trade',
    description: 'Apply for a verified Car AI motor trade account.',
    canonicalPath: '/trade/register',
    noIndex: true,
  });

  const handleLookupCompany = async () => {
    if (!user) {
      setAuthOpen(true);
      return;
    }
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

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      setAuthOpen(true);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await invokeTradeFunction('trade-register', {
        action: 'register',
        legalName,
        tradingName,
        businessStructure,
        companyNumber: businessStructure === 'sole_trader' ? '' : companyNumber,
        vatNumber,
        tradingAddress,
        websiteUrl,
        businessEmail: businessEmail || user.email,
        businessPhone,
        stockListingUrl,
        supportingEvidenceNotes,
        applicantName,
        applicantRole,
        authorityConfirmed,
      });
      navigate('/trade/dashboard?submitted=1');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit application.');
    } finally {
      setSubmitting(false);
    }
  };

  const isSoleTrader = businessStructure === 'sole_trader';

  return (
    <SiteLayout affiliateNotice={affiliate}>
      <div className="bg-[#F2F6FF] py-12 sm:py-16">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
          <Link
            to="/trade"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0057FF] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Car AI for Dealers</span>
          </Link>

          <div className="mt-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-xs sm:p-10">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF4FF] px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-[#0057FF]">
              <Building2 className="h-3.5 w-3.5" />
              Trade application
            </span>
            <h1 className="mt-3 font-display text-3xl font-extrabold text-slate-950">
              Apply for a Car AI trade account
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              Every application is reviewed manually before trade pricing and report credits are
              unlocked.
            </p>

            {!user && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#0057FF]/25 bg-[#EEF4FF] px-4 py-3.5 text-sm text-slate-900">
                <span>
                  Sign in with your <strong>business email</strong> first so we can verify ownership
                  of your account.
                </span>
                <button
                  type="button"
                  onClick={() => setAuthOpen(true)}
                  className="cursor-pointer rounded-xl bg-[#0057FF] px-4 py-2 text-xs font-bold text-white hover:bg-[#0046D5]"
                >
                  Sign in / Create account
                </button>
              </div>
            )}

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
                    <span>Submitting application…</span>
                  </>
                ) : (
                  <>
                    <span>Submit trade application</span>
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
        contextMessage="Sign in or create a Car AI account using your business email to continue your dealer application."
      />
    </SiteLayout>
  );
};
