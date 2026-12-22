import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import {
  checkPublicRateLimit,
  checkUserRateLimit,
  getSupabaseServerConfig,
  hashClientIp,
  logApiUsage,
  requireAuthenticatedUser,
  sanitizeClientError,
} from '../_shared/auth.ts';
import {
  calculateRetailDiscountPence,
  evaluateCampaignEligibility,
  isRetailPartnerEligiblePackage,
  resolveEffectiveDiscountRule,
  type PartnerAgreementRecord,
  type PartnerCampaignRecord,
  type PartnerCreatorStatus,
  type RetailPartnerPackageId,
} from '../_shared/partnerProgramme.ts';
import { CONSUMER_PLAN_SPECS } from '../_shared/pricing.ts';

interface PartnerPortalRequest {
  action?:
    | 'apply'
    | 'track_event'
    | 'validate_promo'
    | 'bind_attribution'
    | 'dashboard'
    | 'accept_agreement'
    | 'redeem_demo_credit';
  // Public application fields
  fullName?: string;
  email?: string;
  creatorName?: string;
  primaryPlatform?: string;
  socialUrls?: string[];
  websiteUrl?: string;
  audienceSize?: string;
  contentCategory?: string;
  country?: string;
  proposedCollaboration?: string;
  consentPrivacy?: boolean;
  consentTerms?: boolean;
  consentDisclosure?: boolean;
  // Tracking / promo validation fields
  code?: string;
  packageId?: string;
  eventType?: 'visit' | 'free_check' | 'registration' | 'checkout_started' | 'report_delivered';
  sessionKey?: string;
  landingPath?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  // Agreement acceptance
  agreementId?: string;
}

interface CreatorRow {
  id: string;
  user_id: string | null;
  full_name: string;
  display_name: string;
  email: string;
  primary_platform: string;
  social_urls: string[];
  website_url: string | null;
  country: string;
  status: PartnerCreatorStatus;
  demo_report_credits: number;
  demo_credits_redeemed: number;
  created_at: string;
}

function cleanCode(raw?: string | null): string {
  return (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
}

async function notifyAdminNewApplication(app: {
  id: string;
  creator_name: string;
  full_name: string;
  email: string;
  primary_platform: string;
  audience_size: string;
}): Promise<void> {
  const webhookUrl = Deno.env.get('PARTNER_ADMIN_NOTIFY_WEBHOOK_URL')?.trim();
  if (!webhookUrl || !webhookUrl.startsWith('https://')) return;
  try {
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'partner_application.submitted',
        applicationId: app.id,
        creatorName: app.creator_name,
        fullName: app.full_name,
        email: app.email,
        platform: app.primary_platform,
        audienceSize: app.audience_size,
        submittedAt: new Date().toISOString(),
      }),
    });
  } catch {
    // Non-blocking notification
  }
}

async function lookupCampaignAndAgreementByCode(
  cfg: { supabaseUrl: string; serviceKey: string },
  code: string,
): Promise<{
  campaign: PartnerCampaignRecord;
  creator: CreatorRow;
  agreement: PartnerAgreementRecord | null;
} | null> {
  const headers = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    Accept: 'application/json',
  };

  // Search by promo_code or referral_code
  const campRes = await fetch(
    `${cfg.supabaseUrl}/rest/v1/partner_campaigns?or=(promo_code.eq.${encodeURIComponent(code)},referral_code.eq.${encodeURIComponent(code)})&limit=1`,
    { headers },
  );
  if (!campRes.ok) return null;
  const camps = (await campRes.json().catch(() => [])) as PartnerCampaignRecord[];
  const campaign = camps[0];
  if (!campaign) return null;

  const [creatorRes, agreementRes] = await Promise.all([
    fetch(`${cfg.supabaseUrl}/rest/v1/partner_creators?id=eq.${encodeURIComponent(campaign.creator_id)}&limit=1`, { headers }),
    fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_agreements?creator_id=eq.${encodeURIComponent(campaign.creator_id)}&status=eq.active&order=version.desc&limit=1`,
      { headers },
    ),
  ]);

  const creators = creatorRes.ok ? ((await creatorRes.json().catch(() => [])) as CreatorRow[]) : [];
  const creator = creators[0];
  if (!creator) return null;

  const agreements = agreementRes.ok
    ? ((await agreementRes.json().catch(() => [])) as PartnerAgreementRecord[])
    : [];

  return {
    campaign,
    creator,
    agreement: agreements[0] ?? null,
  };
}

async function hasCompletedRetailPurchase(
  cfg: { supabaseUrl: string; serviceKey: string },
  userId: string,
): Promise<boolean> {
  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/billing_events?select=event_id&user_id=eq.${encodeURIComponent(userId)}&event_type=in.(checkout.session.completed,checkout.session.async_payment_succeeded)&limit=1`,
    {
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
      },
    },
  );
  if (!res.ok) return false;
  const rows = (await res.json().catch(() => [])) as unknown[];
  return rows.length > 0;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405, undefined, req);
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return errorResponse('Server database configuration unavailable.', 503, undefined, req);
  }

  let body: PartnerPortalRequest;
  try {
    body = (await req.json()) as PartnerPortalRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400, undefined, req);
  }

  const dbHeaders = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
  };

  // =========================================================================
  // 1. PUBLIC: Submit Partner Programme Application
  // =========================================================================
  if (body.action === 'apply') {
    const ipHash = await hashClientIp(req);
    const allowed = await checkPublicRateLimit(ipHash, 'partner-apply', 5, { failClosed: true });
    if (!allowed) {
      return errorResponse(
        'Too many partner applications from this connection. Please try again later.',
        429,
        undefined,
        req,
      );
    }

    const fullName = (body.fullName ?? '').trim();
    const email = (body.email ?? '').trim().toLowerCase();
    const creatorName = (body.creatorName ?? '').trim();
    const primaryPlatform = (body.primaryPlatform ?? '').trim();
    const audienceSize = (body.audienceSize ?? '').trim();
    const contentCategory = (body.contentCategory ?? '').trim();
    const country = (body.country ?? 'United Kingdom').trim();
    const proposedCollaboration = (body.proposedCollaboration ?? '').trim();
    const websiteUrl = (body.websiteUrl ?? '').trim().slice(0, 300) || null;
    const socialUrls = Array.isArray(body.socialUrls)
      ? body.socialUrls
          .map((u) => (typeof u === 'string' ? u.trim() : ''))
          .filter((u) => /^https?:\/\//i.test(u))
          .slice(0, 6)
      : [];

    if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return errorResponse('Provide a valid full name and email address.', 400, undefined, req);
    }
    if (creatorName.length < 2 || primaryPlatform.length < 2 || audienceSize.length < 1) {
      return errorResponse('Provide your creator/channel name, primary platform, and audience size.', 400, undefined, req);
    }
    if (contentCategory.length < 2 || proposedCollaboration.length < 10) {
      return errorResponse('Describe your content category and proposed collaboration (min 10 characters).', 400, undefined, req);
    }
    if (!body.consentPrivacy || !body.consentTerms || !body.consentDisclosure) {
      return errorResponse(
        'You must confirm the privacy, partner terms, and UK advertising disclosure declarations.',
        400,
        undefined,
        req,
      );
    }

    // Optional signed-in caller linkage
    const maybeAuth = await requireAuthenticatedUser(req);
    const applicantUserId = maybeAuth.ok ? maybeAuth.user.id : null;

    const insertRes = await fetch(`${cfg.supabaseUrl}/rest/v1/partner_applications`, {
      method: 'POST',
      headers: { ...dbHeaders, Prefer: 'return=representation' },
      body: JSON.stringify({
        full_name: fullName.slice(0, 140),
        email: email.slice(0, 200),
        creator_name: creatorName.slice(0, 140),
        primary_platform: primaryPlatform.slice(0, 60),
        social_urls: socialUrls,
        website_url: websiteUrl,
        audience_size: audienceSize.slice(0, 60),
        content_category: contentCategory.slice(0, 80),
        country: country.slice(0, 80),
        proposed_collaboration: proposedCollaboration.slice(0, 2500),
        consent_privacy: true,
        consent_terms: true,
        consent_disclosure: true,
        status: 'submitted',
        source: 'public',
        applicant_user_id: applicantUserId,
      }),
    });

    if (!insertRes.ok) {
      return errorResponse('Could not save your partner application. Please retry.', 500, undefined, req);
    }

    const inserted = (await insertRes.json().catch(() => [])) as Array<{ id: string }>;
    const appId = inserted[0]?.id ?? '';

    await fetch(`${cfg.supabaseUrl}/rest/v1/partner_audit_log`, {
      method: 'POST',
      headers: { ...dbHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({
        actor_user_id: applicantUserId,
        actor_role: 'applicant',
        entity_type: 'partner_application',
        entity_id: appId,
        action: 'application_submitted',
        details: { creatorName, primaryPlatform, audienceSize, country },
      }),
    }).catch(() => {});

    await notifyAdminNewApplication({
      id: appId,
      creator_name: creatorName,
      full_name: fullName,
      email,
      primary_platform: primaryPlatform,
      audience_size: audienceSize,
    });

    await logApiUsage({
      userId: applicantUserId,
      clientIpHash: ipHash,
      functionName: 'partner-apply',
      provider: 'internal',
      statusCode: 200,
      latencyMs: 0,
    });

    return jsonResponse(
      {
        success: true,
        applicationId: appId,
        status: 'submitted',
        message:
          'Application received. Our team reviews every creator manually and will contact you if approved to agree commercial terms.',
      },
      200,
      req,
    );
  }

  // =========================================================================
  // 2. PUBLIC: Track Funnel Event & Resolve Active Referral Info
  // =========================================================================
  if (body.action === 'track_event') {
    const code = cleanCode(body.code);
    if (code.length < 2) {
      return jsonResponse({ ok: false }, 200, req);
    }
    const ipHash = await hashClientIp(req);
    const allowed = await checkPublicRateLimit(ipHash, 'partner-track', 120, { failClosed: false });
    if (!allowed) {
      return jsonResponse({ ok: false, rateLimited: true }, 200, req);
    }

    const found = await lookupCampaignAndAgreementByCode(cfg, code);
    if (
      !found ||
      found.creator.status !== 'active' ||
      !found.agreement ||
      found.agreement.status !== 'active' ||
      !found.agreement.accepted_at ||
      found.campaign.status !== 'active'
    ) {
      return jsonResponse({ ok: false }, 200, req);
    }

    const eventType =
      body.eventType &&
      ['visit', 'free_check', 'registration', 'checkout_started', 'report_delivered'].includes(
        body.eventType,
      )
        ? body.eventType
        : 'visit';

    const maybeAuth = await requireAuthenticatedUser(req);

    await fetch(`${cfg.supabaseUrl}/rest/v1/partner_funnel_events`, {
      method: 'POST',
      headers: { ...dbHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({
        creator_id: found.creator.id,
        campaign_id: found.campaign.id,
        referral_code: found.campaign.referral_code,
        session_key: (body.sessionKey ?? '').slice(0, 64) || null,
        user_id: maybeAuth.ok ? maybeAuth.user.id : null,
        event_type: eventType,
        package_id: body.packageId ?? null,
        platform: found.creator.primary_platform,
        utm_source: (body.utmSource ?? '').slice(0, 100) || null,
        utm_medium: (body.utmMedium ?? '').slice(0, 100) || null,
        utm_campaign: (body.utmCampaign ?? '').slice(0, 100) || null,
        landing_path: (body.landingPath ?? '/').slice(0, 250),
      }),
    }).catch(() => {});

    const sampleDiscount = resolveEffectiveDiscountRule({
      packageId: 'single_check',
      agreement: found.agreement,
      campaign: found.campaign,
    });

    return jsonResponse(
      {
        ok: true,
        code: found.campaign.referral_code,
        displayName: found.creator.display_name,
        discountCode: found.campaign.promo_code ?? null,
        attributionWindowDays: found.agreement.attribution_window_days,
        discountSummary:
          sampleDiscount.discountType === 'percent_bps' && sampleDiscount.discountValue > 0
            ? `${(sampleDiscount.discountValue / 100).toFixed(0)}% off eligible retail reports`
            : sampleDiscount.discountType === 'fixed_pence' && sampleDiscount.discountValue > 0
              ? `£${(sampleDiscount.discountValue / 100).toFixed(2)} off eligible retail reports`
              : null,
      },
      200,
      req,
    );
  }

  // =========================================================================
  // 3. PUBLIC / AUTH: Validate Promo Code for a Specific Retail Package
  // =========================================================================
  if (body.action === 'validate_promo') {
    const ipHash = await hashClientIp(req);
    const allowed = await checkPublicRateLimit(ipHash, 'partner-validate-promo', 60, {
      failClosed: true,
    });
    if (!allowed) {
      return errorResponse('Too many promo code validation attempts. Please wait.', 429, undefined, req);
    }

    const code = cleanCode(body.code);
    const packageId = (body.packageId ?? 'single_check').trim();
    if (code.length < 2) {
      return errorResponse('Enter a valid promotional code.', 400, undefined, req);
    }

    if (!isRetailPartnerEligiblePackage(packageId, 'retail')) {
      return jsonResponse(
        {
          valid: false,
          reason:
            'Promotional codes apply to retail consumer vehicle checks only and cannot be used on trade plans.',
        },
        200,
        req,
      );
    }

    const found = await lookupCampaignAndAgreementByCode(cfg, code);
    if (!found) {
      return jsonResponse({ valid: false, reason: 'Promotional code not recognised.' }, 200, req);
    }

    const maybeAuth = await requireAuthenticatedUser(req);
    const isFirstPurchase = maybeAuth.ok
      ? !(await hasCompletedRetailPurchase(cfg, maybeAuth.user.id))
      : true;

    const eligibility = evaluateCampaignEligibility({
      packageId,
      creatorStatus: found.creator.status,
      agreement: found.agreement,
      campaign: found.campaign,
      isFirstRetailPurchase: isFirstPurchase,
      context: 'retail',
    });

    if (!eligibility.eligible || !found.agreement) {
      return jsonResponse(
        { valid: false, reason: eligibility.reason || 'Code is not eligible.' },
        200,
        req,
      );
    }

    const spec = CONSUMER_PLAN_SPECS[packageId as RetailPartnerPackageId];
    const discountRule = resolveEffectiveDiscountRule({
      packageId: packageId as RetailPartnerPackageId,
      agreement: found.agreement,
      campaign: found.campaign,
    });
    const discountPence = calculateRetailDiscountPence(
      spec.pricePence,
      discountRule.discountType,
      discountRule.discountValue,
    );

    return jsonResponse(
      {
        valid: true,
        code: found.campaign.promo_code ?? found.campaign.referral_code,
        creatorName: found.creator.display_name,
        campaignName: found.campaign.name,
        packageId,
        grossPricePence: spec.pricePence,
        discountType: discountRule.discountType,
        discountValue: discountRule.discountValue,
        discountPence,
        finalPricePence: Math.max(0, spec.pricePence - discountPence),
      },
      200,
      req,
    );
  }

  // =========================================================================
  // AUTHENTICATED ACTIONS BELOW
  // =========================================================================
  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) {
    return errorResponse(auth.message, auth.status, undefined, req);
  }
  const user = auth.user;

  // 4. Bind referral attribution to signed-in account across registration/auth/checkout
  if (body.action === 'bind_attribution') {
    const code = cleanCode(body.code);
    if (code.length < 2) {
      return jsonResponse({ ok: false }, 200, req);
    }

    const found = await lookupCampaignAndAgreementByCode(cfg, code);
    if (
      !found ||
      found.creator.status !== 'active' ||
      !found.agreement ||
      found.agreement.status !== 'active' ||
      !found.agreement.accepted_at
    ) {
      return jsonResponse({ ok: false }, 200, req);
    }

    // Never allow self-referral attribution
    if (found.creator.user_id && found.creator.user_id === user.id) {
      return jsonResponse({ ok: false, reason: 'Self-referral is not permitted.' }, 200, req);
    }

    const windowDays = found.agreement.attribution_window_days || 30;
    const expiresAt = new Date(Date.now() + windowDays * 86_400_000).toISOString();

    await fetch(`${cfg.supabaseUrl}/rest/v1/user_referral_attributions?on_conflict=user_id`, {
      method: 'POST',
      headers: { ...dbHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        user_id: user.id,
        creator_id: found.creator.id,
        campaign_id: found.campaign.id,
        referral_code: found.campaign.referral_code,
        promo_code: found.campaign.promo_code ?? null,
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      }),
    });

    await fetch(`${cfg.supabaseUrl}/rest/v1/partner_funnel_events`, {
      method: 'POST',
      headers: { ...dbHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({
        creator_id: found.creator.id,
        campaign_id: found.campaign.id,
        referral_code: found.campaign.referral_code,
        user_id: user.id,
        event_type: 'registration',
        platform: found.creator.primary_platform,
      }),
    }).catch(() => {});

    return jsonResponse({ ok: true, expiresAt }, 200, req);
  }

  // Locate creator profile for this authenticated user (strict isolation!)
  const loadOwnCreator = async (): Promise<CreatorRow | null> => {
    const byUidRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_creators?user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
      { headers: dbHeaders },
    );
    const byUid = byUidRes.ok ? ((await byUidRes.json().catch(() => [])) as CreatorRow[]) : [];
    if (byUid[0]) return byUid[0];

    // One-time secure link if admin approved/invited this exact verified email and user_id is still null
    if (user.email) {
      const byEmailRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/partner_creators?email=ilike.${encodeURIComponent(user.email)}&user_id=is.null&limit=1`,
        { headers: dbHeaders },
      );
      const byEmail = byEmailRes.ok ? ((await byEmailRes.json().catch(() => [])) as CreatorRow[]) : [];
      if (byEmail[0]) {
        const patchRes = await fetch(
          `${cfg.supabaseUrl}/rest/v1/partner_creators?id=eq.${encodeURIComponent(byEmail[0].id)}&user_id=is.null`,
          {
            method: 'PATCH',
            headers: { ...dbHeaders, Prefer: 'return=representation' },
            body: JSON.stringify({ user_id: user.id, updated_at: new Date().toISOString() }),
          },
        );
        if (patchRes.ok) {
          const updated = (await patchRes.json().catch(() => [])) as CreatorRow[];
          if (updated[0]) return updated[0];
        }
      }
    }
    return null;
  };

  // =========================================================================
  // 5. CREATOR PORTAL: Accept Materially New / Revised Commercial Agreement
  // =========================================================================
  if (body.action === 'accept_agreement') {
    const creator = await loadOwnCreator();
    if (!creator) {
      return errorResponse('No approved Car AI partner account is linked to your login.', 403, undefined, req);
    }
    const agreementId = (body.agreementId ?? '').trim();
    if (!agreementId) {
      return errorResponse('agreementId is required.', 400, undefined, req);
    }

    const agRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_agreements?id=eq.${encodeURIComponent(agreementId)}&creator_id=eq.${encodeURIComponent(creator.id)}&status=eq.pending_acceptance&limit=1`,
      { headers: dbHeaders },
    );
    const agRows = agRes.ok ? ((await agRes.json().catch(() => [])) as PartnerAgreementRecord[]) : [];
    const target = agRows[0];
    if (!target) {
      return errorResponse('Pending commercial agreement not found for your account.', 404, undefined, req);
    }

    const nowIso = new Date().toISOString();
    const ipHash = await hashClientIp(req);

    // Supersede any previously active agreement for this creator
    await fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_agreements?creator_id=eq.${encodeURIComponent(creator.id)}&status=eq.active`,
      {
        method: 'PATCH',
        headers: { ...dbHeaders, Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'superseded', updated_at: nowIso }),
      },
    );

    // Activate accepted agreement
    const activateRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/partner_agreements?id=eq.${encodeURIComponent(target.id)}`,
      {
        method: 'PATCH',
        headers: { ...dbHeaders, Prefer: 'return=minimal' },
        body: JSON.stringify({
          status: 'active',
          accepted_at: nowIso,
          accepted_by_user_id: user.id,
          accepted_ip_hash: ipHash,
          updated_at: nowIso,
        }),
      },
    );
    if (!activateRes.ok) {
      return errorResponse('Could not record agreement acceptance. Please retry.', 500, undefined, req);
    }

    // Activate creator account if pending_agreement
    if (creator.status === 'pending_agreement') {
      await fetch(
        `${cfg.supabaseUrl}/rest/v1/partner_creators?id=eq.${encodeURIComponent(creator.id)}`,
        {
          method: 'PATCH',
          headers: { ...dbHeaders, Prefer: 'return=minimal' },
          body: JSON.stringify({ status: 'active', updated_at: nowIso }),
        },
      );
    }

    await fetch(`${cfg.supabaseUrl}/rest/v1/partner_audit_log`, {
      method: 'POST',
      headers: { ...dbHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({
        actor_user_id: user.id,
        actor_role: 'creator',
        entity_type: 'partner_agreement',
        entity_id: target.id,
        action: 'agreement_accepted',
        details: { creatorId: creator.id, version: target.version },
      }),
    }).catch(() => {});

    return jsonResponse({ success: true, agreementId: target.id, version: target.version }, 200, req);
  }

  // =========================================================================
  // 6. CREATOR PORTAL: Redeem Approved Complimentary Demo Credit
  // =========================================================================
  if (body.action === 'redeem_demo_credit') {
    const withinLimit = await checkUserRateLimit(user.id, 'partner-demo-redeem', 10, {
      failClosed: true,
    });
    if (!withinLimit) {
      return errorResponse('Too many demo credit redemption attempts.', 429, undefined, req);
    }

    const creator = await loadOwnCreator();
    if (!creator) {
      return errorResponse('No partner account found.', 403, undefined, req);
    }

    const rpcRes = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/redeem_creator_demo_credit`, {
      method: 'POST',
      headers: dbHeaders,
      body: JSON.stringify({ p_creator_id: creator.id, p_user_id: user.id }),
    });
    const rpcJson = (await rpcRes.json().catch(() => ({ ok: false }))) as {
      ok?: boolean;
      remainingDemoCredits?: number;
      reason?: string;
    };
    if (!rpcRes.ok || !rpcJson.ok) {
      return errorResponse(
        sanitizeClientError(rpcJson.reason, 'Unable to redeem demo report credit.'),
        400,
        undefined,
        req,
      );
    }
    return jsonResponse(
      {
        success: true,
        remainingDemoCredits: rpcJson.remainingDemoCredits ?? 0,
      },
      200,
      req,
    );
  }

  // =========================================================================
  // 7. CREATOR PORTAL: Dashboard (Strictly Own Records, Zero Customer PII)
  // =========================================================================
  if (body.action === 'dashboard') {
    const creator = await loadOwnCreator();
    if (!creator) {
      // Check if user has a submitted/under_review application so UI shows clear status
      let applicationStatus: string | null = null;
      if (user.email) {
        const appRes = await fetch(
          `${cfg.supabaseUrl}/rest/v1/partner_applications?email=ilike.${encodeURIComponent(user.email)}&select=status,created_at&order=created_at.desc&limit=1`,
          { headers: dbHeaders },
        );
        const apps = appRes.ok
          ? ((await appRes.json().catch(() => [])) as Array<{ status?: string }>)
          : [];
        applicationStatus = apps[0]?.status ?? null;
      }
      return jsonResponse(
        {
          success: true,
          hasCreatorAccount: false,
          applicationStatus,
        },
        200,
        req,
      );
    }

    const cid = encodeURIComponent(creator.id);
    const [agreementsRes, campaignsRes, funnelRes, ledgerRes, payoutsRes] = await Promise.all([
      fetch(
        `${cfg.supabaseUrl}/rest/v1/partner_agreements?creator_id=eq.${cid}&order=version.desc&limit=10`,
        { headers: dbHeaders },
      ),
      fetch(
        `${cfg.supabaseUrl}/rest/v1/partner_campaigns?creator_id=eq.${cid}&order=created_at.desc&limit=50`,
        { headers: dbHeaders },
      ),
      fetch(
        `${cfg.supabaseUrl}/rest/v1/partner_funnel_events?creator_id=eq.${cid}&select=campaign_id,event_type,created_at&limit=5000`,
        { headers: dbHeaders },
      ),
      fetch(
        `${cfg.supabaseUrl}/rest/v1/partner_commission_ledger?creator_id=eq.${cid}&select=id,campaign_id,agreement_version,package_id,report_credits_sold,attribution_source,promo_code_used,gross_amount_pence,discount_pence,net_ex_vat_pence,commission_type,commission_rate_value,commission_pence,currency,status,payable_after,payout_id,created_at&order=created_at.desc&limit=250`,
        { headers: dbHeaders },
      ),
      fetch(
        `${cfg.supabaseUrl}/rest/v1/partner_payouts?creator_id=eq.${cid}&order=created_at.desc&limit=50`,
        { headers: dbHeaders },
      ),
    ]);

    const agreements = agreementsRes.ok
      ? ((await agreementsRes.json().catch(() => [])) as PartnerAgreementRecord[])
      : [];
    const campaigns = campaignsRes.ok
      ? ((await campaignsRes.json().catch(() => [])) as PartnerCampaignRecord[])
      : [];
    const funnelRows = funnelRes.ok
      ? ((await funnelRes.json().catch(() => [])) as Array<{
          campaign_id: string | null;
          event_type: string;
        }>)
      : [];
    const ledgerRows = ledgerRes.ok
      ? ((await ledgerRes.json().catch(() => [])) as Array<{
          id: string;
          campaign_id: string | null;
          agreement_version: number;
          package_id: string;
          report_credits_sold: number;
          attribution_source: string;
          promo_code_used: string | null;
          gross_amount_pence: number;
          discount_pence: number;
          net_ex_vat_pence: number;
          commission_type: string;
          commission_rate_value: number;
          commission_pence: number;
          currency: string;
          status: string;
          payable_after: string;
          payout_id: string | null;
          created_at: string;
        }>)
      : [];
    const payouts = payoutsRes.ok ? ((await payoutsRes.json().catch(() => [])) as unknown[]) : [];

    const activeAgreement = agreements.find((a) => a.status === 'active') ?? null;
    const pendingAgreement = agreements.find((a) => a.status === 'pending_acceptance') ?? null;

    let visits = 0;
    let freeChecks = 0;
    let registrations = 0;
    const campaignStats: Record<
      string,
      { visits: number; freeChecks: number; registrations: number; sales: number; commissionPence: number }
    > = {};

    for (const c of campaigns) {
      campaignStats[c.id] = { visits: 0, freeChecks: 0, registrations: 0, sales: 0, commissionPence: 0 };
    }

    for (const ev of funnelRows) {
      if (ev.event_type === 'visit') visits += 1;
      if (ev.event_type === 'free_check') freeChecks += 1;
      if (ev.event_type === 'registration') registrations += 1;
      if (ev.campaign_id && campaignStats[ev.campaign_id]) {
        if (ev.event_type === 'visit') campaignStats[ev.campaign_id]!.visits += 1;
        if (ev.event_type === 'free_check') campaignStats[ev.campaign_id]!.freeChecks += 1;
        if (ev.event_type === 'registration') campaignStats[ev.campaign_id]!.registrations += 1;
      }
    }

    let completedPurchases = 0;
    let totalEarnedPence = 0;
    let pendingPence = 0;
    let approvedPence = 0;
    let availablePence = 0;
    let paidPence = 0;
    const nowMs = Date.now();

    for (const row of ledgerRows) {
      const isActiveSale = row.status !== 'reversed' && row.status !== 'disputed';
      if (isActiveSale) {
        completedPurchases += 1;
        totalEarnedPence += row.commission_pence;
        if (row.campaign_id && campaignStats[row.campaign_id]) {
          campaignStats[row.campaign_id]!.sales += 1;
          campaignStats[row.campaign_id]!.commissionPence += row.commission_pence;
        }
      }
      if (row.status === 'pending') {
        pendingPence += row.commission_pence;
      } else if (row.status === 'approved') {
        approvedPence += row.commission_pence;
        if (Date.parse(row.payable_after) <= nowMs) {
          availablePence += row.commission_pence;
        }
      } else if (row.status === 'payable') {
        availablePence += row.commission_pence;
      } else if (row.status === 'paid') {
        paidPence += row.commission_pence;
      }
    }

    const conversionRatePct =
      visits > 0 ? Number(((completedPurchases / visits) * 100).toFixed(2)) : 0;

    return jsonResponse(
      {
        success: true,
        hasCreatorAccount: true,
        creator: {
          id: creator.id,
          displayName: creator.display_name,
          fullName: creator.full_name,
          email: creator.email,
          primaryPlatform: creator.primary_platform,
          status: creator.status,
          demoReportCredits: creator.demo_report_credits,
          demoCreditsRedeemed: creator.demo_credits_redeemed,
        },
        activeAgreement,
        pendingAgreement,
        campaigns: campaigns.map((c) => ({
          ...c,
          referralUrl: `https://carintelligence.co.uk/r/${c.referral_code}`,
          stats: campaignStats[c.id] ?? {
            visits: 0,
            freeChecks: 0,
            registrations: 0,
            sales: 0,
            commissionPence: 0,
          },
        })),
        metrics: {
          visits,
          freeChecks,
          registrations,
          completedPurchases,
          conversionRatePct,
          totalEarnedPence,
          pendingPence,
          approvedPence,
          availablePence,
          paidPence,
          minimumPayoutPence: activeAgreement?.minimum_payout_pence ?? 2500,
          holdingPeriodDays: activeAgreement?.holding_period_days ?? 14,
          attributionWindowDays: activeAgreement?.attribution_window_days ?? 30,
        },
        // Strictly anonymised ledger — ZERO customer personal info
        ledger: ledgerRows,
        payouts,
      },
      200,
      req,
    );
  }

  return errorResponse('Unsupported partner-portal action.', 400, undefined, req);
});
