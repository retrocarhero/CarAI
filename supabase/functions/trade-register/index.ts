import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig, requireAuthenticatedUser } from '../_shared/auth.ts';
import {
  appendDealerAuditLog,
  extractHostname,
  fetchAuthUserEmailConfirmed,
  getActiveDealerMembership,
  lookupCompaniesHouse,
  normaliseCompanyNumber,
} from '../_shared/trade.ts';

interface RegisterBody {
  action?: 'register' | 'lookup_company';
  legalName?: string;
  tradingName?: string;
  businessStructure?: string;
  companyNumber?: string;
  vatNumber?: string;
  tradingAddress?: string;
  websiteUrl?: string;
  businessEmail?: string;
  businessPhone?: string;
  stockListingUrl?: string;
  supportingEvidenceNotes?: string;
  applicantName?: string;
  applicantRole?: string;
  authorityConfirmed?: boolean;
}

const VALID_STRUCTURES = new Set([
  'limited_company',
  'llp',
  'partnership',
  'sole_trader',
  'other',
]);

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) return errorResponse(auth.message, auth.status);

  let body: RegisterBody;
  try {
    body = (await req.json()) as RegisterBody;
  } catch {
    return errorResponse('Invalid JSON request body.', 400);
  }

  // Optional live Companies House preview during registration
  if (body.action === 'lookup_company') {
    const cleanNum = normaliseCompanyNumber(body.companyNumber);
    if (!cleanNum) {
      return errorResponse('Enter a valid UK Companies House number (e.g. 12345678).', 400);
    }
    const result = await lookupCompaniesHouse(cleanNum);
    return jsonResponse({ success: true, companyNumber: cleanNum, companiesHouse: result });
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return errorResponse('Server database configuration unavailable.', 500);
  }

  // Prevent creating duplicate orgs from the same active dealer user
  const existingMem = await getActiveDealerMembership(auth.user.id);
  if (existingMem) {
    return jsonResponse({
      success: true,
      alreadyExists: true,
      organisation: existingMem.organisation,
    });
  }

  const legalName = (body.legalName ?? '').trim().slice(0, 160);
  const tradingName = (body.tradingName ?? '').trim().slice(0, 160) || null;
  const structure = (body.businessStructure ?? '').trim();
  const tradingAddress = (body.tradingAddress ?? '').trim().slice(0, 400);
  const businessEmail = (body.businessEmail ?? '').trim().toLowerCase().slice(0, 200);
  const businessPhone = (body.businessPhone ?? '').trim().slice(0, 40);
  const websiteUrl = (body.websiteUrl ?? '').trim().slice(0, 300) || null;
  const stockListingUrl = (body.stockListingUrl ?? '').trim().slice(0, 400) || null;
  const supportingNotes = (body.supportingEvidenceNotes ?? '').trim().slice(0, 2000) || null;
  const applicantName = (body.applicantName ?? '').trim().slice(0, 120);
  const applicantRole = (body.applicantRole ?? '').trim().slice(0, 100);
  const vatNumber = (body.vatNumber ?? '').trim().toUpperCase().slice(0, 30) || null;
  const rawCompanyNum = (body.companyNumber ?? '').trim();
  const normCompanyNum = normaliseCompanyNumber(rawCompanyNum);
  const websiteDomain = extractHostname(websiteUrl);

  if (!legalName) return errorResponse('Legal business name is required.', 400);
  if (!VALID_STRUCTURES.has(structure)) return errorResponse('Select a valid business structure.', 400);
  if (!tradingAddress) return errorResponse('Trading address is required.', 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(businessEmail)) {
    return errorResponse('Valid business email is required.', 400);
  }
  if (!businessPhone) return errorResponse('Business telephone is required.', 400);
  if (!applicantName || !applicantRole) {
    return errorResponse('Applicant name and role are required.', 400);
  }
  if (body.authorityConfirmed !== true) {
    return errorResponse('Please confirm you are authorised to act for this business.', 400);
  }

  // Sole traders are NOT required to supply a company number or VAT number,
  // but we ask for at least a public stock listing, website, or supporting evidence note.
  if (structure === 'sole_trader' && !stockListingUrl && !websiteUrl && !supportingNotes) {
    return errorResponse(
      'For sole trader verification, provide a public stock listing link, dealership website, or supporting business details.',
      400,
    );
  }

  const emailConfirmed = await fetchAuthUserEmailConfirmed(req);
  const emailMatchesAccount =
    Boolean(auth.user.email) && auth.user.email!.toLowerCase() === businessEmail;
  const applicantEmailVerified = emailConfirmed && emailMatchesAccount;

  // Run Companies House lookup when a company number is supplied (never auto-approves)
  const companiesHouseResult = normCompanyNum ? await lookupCompaniesHouse(normCompanyNum) : null;

  const headers = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
  };

  // Duplicate detection against existing dealer_organisations
  const duplicateFlags: Array<{ field: string; matchedOrgId: string; matchedName: string }> = [];
  const orFilters: string[] = [`business_email.ilike.${encodeURIComponent(businessEmail)}`];
  if (normCompanyNum) orFilters.push(`normalised_company_number.eq.${encodeURIComponent(normCompanyNum)}`);
  if (websiteDomain) orFilters.push(`website_domain.eq.${encodeURIComponent(websiteDomain)}`);
  if (businessPhone.replace(/\D/g, '').length >= 8) {
    orFilters.push(`business_phone.eq.${encodeURIComponent(businessPhone)}`);
  }

  const dupRes = await fetch(
    `${cfg.supabaseUrl}/rest/v1/dealer_organisations?select=id,legal_name,business_email,normalised_company_number,website_domain,business_phone&or=(${orFilters.join(',')})&limit=10`,
    { headers },
  );
  if (dupRes.ok) {
    const matches = (await dupRes.json().catch(() => [])) as Array<{
      id: string;
      legal_name: string;
      business_email: string;
      normalised_company_number: string | null;
      website_domain: string | null;
      business_phone: string;
    }>;
    for (const m of matches) {
      if (normCompanyNum && m.normalised_company_number === normCompanyNum) {
        duplicateFlags.push({ field: 'company_number', matchedOrgId: m.id, matchedName: m.legal_name });
      }
      if (m.business_email.toLowerCase() === businessEmail) {
        duplicateFlags.push({ field: 'business_email', matchedOrgId: m.id, matchedName: m.legal_name });
      }
      if (websiteDomain && m.website_domain === websiteDomain) {
        duplicateFlags.push({ field: 'website_domain', matchedOrgId: m.id, matchedName: m.legal_name });
      }
      if (m.business_phone === businessPhone) {
        duplicateFlags.push({ field: 'business_phone', matchedOrgId: m.id, matchedName: m.legal_name });
      }
    }
  }

  // Cross-reference optional verified UK dealer directory (if populated; never auto-approves)
  let directoryMatchData: Record<string, unknown> = { checked: true, match: null };
  const dirFilters: string[] = [];
  if (normCompanyNum) dirFilters.push(`company_number.ilike.${encodeURIComponent(normCompanyNum)}`);
  if (websiteDomain) dirFilters.push(`website_domain.ilike.${encodeURIComponent(websiteDomain)}`);
  if (dirFilters.length > 0) {
    const dirRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/verified_uk_dealers_directory?select=id,company_number,business_name,postcode,website_domain,source&or=(${dirFilters.join(',')})&limit=3`,
      { headers },
    );
    if (dirRes.ok) {
      const dirRows = (await dirRes.json().catch(() => [])) as Array<Record<string, unknown>>;
      directoryMatchData = { checked: true, match: dirRows[0] ?? null, matchCount: dirRows.length };
    }
  }

  // NEVER auto-approve — status is always pending_review (or unverified if email not verified)
  const initialStatus = applicantEmailVerified ? 'pending_review' : 'unverified';

  const insertRes = await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_organisations`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify({
      legal_name: legalName,
      trading_name: tradingName,
      business_structure: structure,
      company_number: rawCompanyNum || null,
      normalised_company_number: normCompanyNum,
      vat_number: vatNumber,
      trading_address: tradingAddress,
      website_url: websiteUrl,
      website_domain: websiteDomain,
      business_email: businessEmail,
      business_phone: businessPhone,
      stock_listing_url: stockListingUrl,
      supporting_evidence_notes: supportingNotes,
      applicant_name: applicantName,
      applicant_role: applicantRole,
      applicant_user_id: auth.user.id,
      applicant_email_verified: applicantEmailVerified,
      applicant_authority_confirmed: true,
      verification_status: initialStatus,
      companies_house_data: companiesHouseResult,
      companies_house_checked_at: companiesHouseResult ? new Date().toISOString() : null,
      directory_match_data: directoryMatchData,
      duplicate_flags: duplicateFlags,
    }),
  });

  if (!insertRes.ok) {
    const errText = await insertRes.text().catch(() => '');
    console.error('[trade-register] Insert failed:', insertRes.status, errText);
    return errorResponse('Could not submit dealer application. Please try again.', 500);
  }

  const createdRows = (await insertRes.json()) as Array<Record<string, unknown>>;
  const org = createdRows[0];
  const orgId = String(org?.id ?? '');

  // Create owner membership
  await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_memberships`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=minimal' },
    body: JSON.stringify({
      organisation_id: orgId,
      user_id: auth.user.id,
      invited_email: auth.user.email ?? businessEmail,
      role: 'owner',
      status: 'active',
    }),
  });

  await appendDealerAuditLog({
    organisationId: orgId,
    actorUserId: auth.user.id,
    actorEmail: auth.user.email ?? businessEmail,
    action: 'application_submitted',
    previousStatus: null,
    newStatus: initialStatus,
    reason: applicantEmailVerified
      ? 'Dealer application submitted with verified email.'
      : 'Dealer application submitted; awaiting verified business email match.',
    metadata: {
      structure,
      duplicateCount: duplicateFlags.length,
      companiesHouseFound: Boolean(companiesHouseResult?.found),
      directoryMatchCount: directoryMatchData.matchCount ?? 0,
    },
  });

  return jsonResponse({
    success: true,
    organisation: org,
    emailVerified: applicantEmailVerified,
    note: applicantEmailVerified
      ? 'Application submitted and queued for manual review.'
      : 'Application saved as unverified. Please sign in with your verified business email (and confirm your email link) or wait for manual review.',
  });
});
