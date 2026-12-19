import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig } from '../_shared/auth.ts';
import {
  appendDealerAuditLog,
  calculateUnitEconomics,
  fetchPricingConfig,
  sumReportVariableCostPence,
  type TradePackageRow,
} from '../_shared/trade.ts';
import {
  authenticatePartnerClient,
  authorizePartnerActor,
  hasPartnerScope,
  projectReportForPartner,
  resolveLinkedApprovedDealer,
  sha256Hex,
  validatePartnerRedirectUrl,
  writeIntegrationAuditLog,
  type ExternalActorInput,
  type PartnerScope,
} from '../_shared/integration.ts';
import { formatUkVrm, isValidUkVrm, normaliseVrm } from '../_shared/vrm.ts';

type PartnerAction =
  | 'connect_dealer'
  | 'dealer_status'
  | 'disconnect_dealer'
  | 'catalog'
  | 'identify_vehicle'
  | 'create_checkout'
  | 'create_billing_portal'
  | 'generate_report'
  | 'get_report'
  | 'list_reports'
  | 'associate_report';

interface PartnerApiBody {
  action?: PartnerAction;
  externalDealerId?: string;
  externalDealerName?: string;
  connectToken?: string;
  actor?: ExternalActorInput;
  vrm?: string;
  packageId?: string;
  successUrl?: string;
  cancelUrl?: string;
  returnUrl?: string;
  idempotencyKey?: string;
  reportId?: string;
  reportTier?: 'current_comprehensive';
  externalVehicleId?: string;
  externalRecordType?: string;
  externalReference?: string;
  externalMetadata?: Record<string, unknown>;
  /** Reuse a completed/partial report for the same VRM within N hours (default 24, max 168). */
  reuseRecentHours?: number;
  /** Set true to explicitly bypass recent-report reuse and generate a fresh paid report. */
  forceNew?: boolean;
  status?: string;
  limit?: number;
  reason?: string;
}

function resolveRestRoute(
  req: Request,
  body: PartnerApiBody,
): { action: PartnerAction | null; pathParams: Record<string, string> } {
  if (body.action) return { action: body.action, pathParams: {} };

  const url = new URL(req.url);
  // Strip Supabase prefix `/functions/v1/partner-api` or `/partner-api`
  const subPath = url.pathname
    .replace(/^\/functions\/v1\/partner-api/i, '')
    .replace(/^\/partner-api/i, '')
    .replace(/\/+$/, '');
  const method = req.method.toUpperCase();

  if (method === 'POST' && subPath === '/v1/dealers/connect') {
    return { action: 'connect_dealer', pathParams: {} };
  }
  const dealerMatch = subPath.match(/^\/v1\/dealers\/([^/]+)$/);
  if (dealerMatch?.[1]) {
    const externalDealerId = decodeURIComponent(dealerMatch[1]);
    if (method === 'GET') return { action: 'dealer_status', pathParams: { externalDealerId } };
    if (method === 'DELETE') {
      return { action: 'disconnect_dealer', pathParams: { externalDealerId } };
    }
  }
  if (method === 'GET' && subPath === '/v1/catalog') {
    return { action: 'catalog', pathParams: {} };
  }
  if (method === 'POST' && subPath === '/v1/vehicles/identify') {
    return { action: 'identify_vehicle', pathParams: {} };
  }
  if (method === 'POST' && subPath === '/v1/billing/checkout') {
    return { action: 'create_checkout', pathParams: {} };
  }
  if (method === 'POST' && subPath === '/v1/billing/portal') {
    return { action: 'create_billing_portal', pathParams: {} };
  }
  if (method === 'POST' && subPath === '/v1/reports') {
    return { action: 'generate_report', pathParams: {} };
  }
  if (method === 'GET' && subPath === '/v1/reports') {
    return { action: 'list_reports', pathParams: {} };
  }
  const assocMatch = subPath.match(/^\/v1\/reports\/([^/]+)\/associate$/);
  if (method === 'POST' && assocMatch?.[1]) {
    return { action: 'associate_report', pathParams: { reportId: decodeURIComponent(assocMatch[1]) } };
  }
  const reportMatch = subPath.match(/^\/v1\/reports\/([^/]+)$/);
  if (method === 'GET' && reportMatch?.[1]) {
    return { action: 'get_report', pathParams: { reportId: decodeURIComponent(reportMatch[1]) } };
  }

  return { action: null, pathParams: {} };
}

function isValidIdempotencyKey(raw: string | undefined): boolean {
  const trimmed = (raw ?? '').trim();
  return trimmed.length >= 8 && trimmed.length <= 120 && /^[A-Za-z0-9:._-]+$/.test(trimmed);
}

/**
 * Reusable Server-to-Server External Partner Integration API (DealShield & future automotive platforms).
 *
 * Authentication: `X-CarAI-Partner-Key: cai_pk_<secret>` (hashed server-side; never browser-exposed).
 * Single source of truth: Car AI owns trade accounts, verification, pricing, Stripe billing,
 * FIFO credit ledgers, report generation, and supplier licensing controls.
 */
Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (!['GET', 'POST', 'DELETE'].includes(req.method.toUpperCase())) {
    return errorResponse('Method not allowed. Use GET, POST, or DELETE.', 405);
  }

  const startedAt = Date.now();
  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return errorResponse('Server database configuration unavailable.', 500);
  }

  const partnerAuth = await authenticatePartnerClient(req);
  if (!partnerAuth.ok) {
    return jsonResponse(
      { error: partnerAuth.message, code: partnerAuth.code },
      partnerAuth.status,
    );
  }
  const partner = partnerAuth.partner;

  let body: PartnerApiBody = {};
  if (req.method.toUpperCase() === 'POST' || req.method.toUpperCase() === 'DELETE') {
    const rawText = await req.text().catch(() => '');
    if (rawText.trim()) {
      try {
        body = JSON.parse(rawText) as PartnerApiBody;
      } catch {
        return errorResponse('Invalid JSON request body.', 400);
      }
    }
  }

  const url = new URL(req.url);
  const { action, pathParams } = resolveRestRoute(req, body);
  if (!action) {
    return errorResponse(
      'Specify a valid partner action or REST route (e.g. /v1/catalog, /v1/vehicles/identify, /v1/reports).',
      400,
    );
  }

  const externalDealerId = (
    body.externalDealerId ??
    pathParams.externalDealerId ??
    url.searchParams.get('externalDealerId') ??
    req.headers.get('x-carai-external-dealer-id') ??
    ''
  ).trim();

  const dbHeaders = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
  };

  const reply = async <T extends Record<string, unknown>>(
    payload: T,
    status = 200,
    auditMeta?: {
      organisationId?: string | null;
      vrm?: string | null;
      reportId?: string | null;
      idempotencyKey?: string | null;
      actor?: ExternalActorInput | null;
      extra?: Record<string, unknown>;
    },
  ): Promise<Response> => {
    await writeIntegrationAuditLog({
      partnerClientId: partner.id,
      organisationId: auditMeta?.organisationId ?? null,
      externalDealerId: externalDealerId || null,
      externalActorId: auditMeta?.actor?.externalUserId ?? body.actor?.externalUserId ?? null,
      externalActorEmail: auditMeta?.actor?.email ?? body.actor?.email ?? null,
      action,
      vrm: auditMeta?.vrm ?? null,
      reportId: auditMeta?.reportId ?? null,
      idempotencyKey: auditMeta?.idempotencyKey ?? body.idempotencyKey ?? null,
      statusCode: status,
      latencyMs: Date.now() - startedAt,
      metadata: { partnerSlug: partner.slug, ...(auditMeta?.extra ?? {}) },
    });
    return jsonResponse(payload, status);
  };

  const fail = (
    message: string,
    status: number,
    code: string,
    organisationId?: string | null,
  ) => reply({ error: message, code }, status, { organisationId });

  const requireScope = (scope: PartnerScope, link: Parameters<typeof hasPartnerScope>[1]) => {
    if (!hasPartnerScope(partner, link, scope)) {
      return `Scope "${scope}" is not granted for this partner or dealership connection.`;
    }
    return null;
  };

  // --------------------------------------------------------------------------
  // 1. CONNECT DEALER (single-use dealer-consented token from Car AI dashboard)
  // --------------------------------------------------------------------------
  if (action === 'connect_dealer') {
    const scopeErr = requireScope('dealers:connect', null);
    if (scopeErr) return fail(scopeErr, 403, 'SCOPE_DENIED');

    const rawToken = (body.connectToken ?? '').trim();
    if (!rawToken.startsWith('cai_link_') || rawToken.length < 24) {
      return fail('A valid Car AI Connect Token (cai_link_...) is required.', 400, 'INVALID_TOKEN');
    }
    if (!externalDealerId || externalDealerId.length > 120) {
      return fail('externalDealerId is required.', 400, 'EXTERNAL_DEALER_ID_REQUIRED');
    }

    const tokenHash = await sha256Hex(rawToken);
    const rpcRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/rpc/consume_integration_connect_token`,
      {
        method: 'POST',
        headers: dbHeaders,
        body: JSON.stringify({
          p_token_hash: tokenHash,
          p_partner_client_id: partner.id,
          p_partner_slug: partner.slug,
          p_external_dealer_id: externalDealerId,
          p_external_dealer_name: body.externalDealerName?.trim().slice(0, 160) || null,
        }),
      },
    );
    const rpcData = (await rpcRes.json().catch(() => ({ ok: false }))) as {
      ok?: boolean;
      error?: string;
      linkId?: string;
      organisationId?: string;
      legalName?: string;
      tradingName?: string | null;
      verificationStatus?: string;
      externalDealerId?: string;
      grantedScopes?: string[];
    };

    if (!rpcRes.ok || !rpcData.ok || !rpcData.organisationId) {
      return fail(
        rpcData.error || 'Could not link dealership account.',
        400,
        'CONNECT_FAILED',
      );
    }

    await appendDealerAuditLog({
      organisationId: rpcData.organisationId,
      action: 'partner_connected',
      reason: `Connected dealership to external partner "${partner.name}" (${partner.slug}).`,
      metadata: {
        partnerSlug: partner.slug,
        externalDealerId,
        linkId: rpcData.linkId,
      },
    });

    return reply(
      {
        success: true,
        connection: {
          linkId: rpcData.linkId,
          partnerSlug: partner.slug,
          externalDealerId: rpcData.externalDealerId,
          organisationId: rpcData.organisationId,
          legalName: rpcData.legalName,
          tradingName: rpcData.tradingName ?? null,
          verificationStatus: rpcData.verificationStatus,
          grantedScopes: rpcData.grantedScopes ?? [],
        },
      },
      200,
      { organisationId: rpcData.organisationId },
    );
  }

  // All remaining actions require an active, approved dealership link
  const dealerCtx = await resolveLinkedApprovedDealer(partner, externalDealerId);
  if (!dealerCtx.ok) {
    return fail(dealerCtx.message, dealerCtx.status, dealerCtx.code);
  }
  const { link, organisation } = dealerCtx;
  const orgId = organisation.id;

  const fetchActiveCreditSummary = async () => {
    const bRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_credit_batches?organisation_id=eq.${encodeURIComponent(orgId)}&credits_remaining=gt.0&order=expires_at.asc&limit=50`,
      { headers: dbHeaders },
    );
    const all = bRes.ok
      ? ((await bRes.json().catch(() => [])) as Array<{
          id: string;
          source_type: string;
          package_id: string | null;
          credits_granted: number;
          credits_remaining: number;
          expires_at: string;
        }>)
      : [];
    const nowMs = Date.now();
    const active = all.filter((b) => Date.parse(b.expires_at) > nowMs);
    const availableCredits = active.reduce((s, b) => s + b.credits_remaining, 0);
    return {
      availableCredits,
      earliestExpiry: active[0]?.expires_at ?? null,
      activeBatches: active.map((b) => ({
        batchId: b.id,
        sourceType: b.source_type,
        packageId: b.package_id,
        creditsRemaining: b.credits_remaining,
        expiresAt: b.expires_at,
      })),
    };
  };

  // --------------------------------------------------------------------------
  // 2. DEALER STATUS
  // --------------------------------------------------------------------------
  if (action === 'dealer_status') {
    const scopeErr = requireScope('catalog:read', link);
    if (scopeErr) return fail(scopeErr, 403, 'SCOPE_DENIED', orgId);

    const credits = await fetchActiveCreditSummary();
    return reply(
      {
        success: true,
        dealer: {
          externalDealerId: link.external_dealer_id,
          organisationId: orgId,
          legalName: organisation.legal_name,
          tradingName: organisation.trading_name,
          verificationStatus: organisation.verification_status,
          grantedScopes: link.granted_scopes,
          subscription: {
            activePackageId: organisation.active_package_id,
            status: organisation.stripe_subscription_status,
            currentPeriodEnd: organisation.current_period_end,
          },
          credits,
          licensing: {
            downloadEnabled: Boolean(organisation.licensing_flags?.download_enabled),
            shareEnabled: Boolean(organisation.licensing_flags?.share_enabled),
            aiFollowupEnabled: Boolean(organisation.licensing_flags?.ai_followup_enabled),
            reuseEnabled: Boolean(organisation.licensing_flags?.reuse_enabled),
          },
        },
      },
      200,
      { organisationId: orgId },
    );
  }

  // --------------------------------------------------------------------------
  // 3. DISCONNECT DEALER
  // --------------------------------------------------------------------------
  if (action === 'disconnect_dealer') {
    const scopeErr = requireScope('dealers:connect', link);
    if (scopeErr) return fail(scopeErr, 403, 'SCOPE_DENIED', orgId);

    const actorAuth = await authorizePartnerActor({
      organisation,
      partnerSlug: partner.slug,
      actor: body.actor,
      allowedRoles: ['owner', 'manager'],
    });
    if (!actorAuth.ok) return fail(actorAuth.message, actorAuth.status, actorAuth.code, orgId);

    await fetch(
      `${cfg.supabaseUrl}/rest/v1/integration_dealer_links?id=eq.${encodeURIComponent(link.id)}`,
      {
        method: 'PATCH',
        headers: { ...dbHeaders, Prefer: 'return=minimal' },
        body: JSON.stringify({
          status: 'revoked',
          revoked_at: new Date().toISOString(),
          revoked_reason: body.reason?.trim().slice(0, 300) || `Disconnected via ${partner.slug}`,
          updated_at: new Date().toISOString(),
        }),
      },
    );

    await appendDealerAuditLog({
      organisationId: orgId,
      actorUserId: actorAuth.carAiUserId,
      actorEmail: actorAuth.email,
      action: 'partner_disconnected',
      reason: body.reason?.trim().slice(0, 300) || `Disconnected partner "${partner.slug}".`,
      metadata: { partnerSlug: partner.slug, externalDealerId },
    });

    return reply({ success: true, disconnected: true, externalDealerId }, 200, {
      organisationId: orgId,
    });
  }

  // --------------------------------------------------------------------------
  // 4. CATALOG (centrally configured trade pricing, report types & live credits)
  // --------------------------------------------------------------------------
  if (action === 'catalog') {
    const scopeErr = requireScope('catalog:read', link);
    if (scopeErr) return fail(scopeErr, 403, 'SCOPE_DENIED', orgId);

    const [{ settings, endpoints }, pkgRes, credits] = await Promise.all([
      fetchPricingConfig(),
      fetch(
        `${cfg.supabaseUrl}/rest/v1/trade_packages?status=neq.archived&order=sort_order.asc`,
        { headers: dbHeaders },
      ),
      fetchActiveCreditSummary(),
    ]);

    const packages = pkgRes.ok ? ((await pkgRes.json().catch(() => [])) as TradePackageRow[]) : [];
    const stripeKey =
      Deno.env.get('STRIPE_TRADE_SECRET_KEY')?.trim() ||
      Deno.env.get('STRIPE_SECRET_KEY')?.trim() ||
      '';
    const isLiveKey = stripeKey.startsWith('sk_live_') || stripeKey.startsWith('rk_live_');
    const envLiveFlag = Deno.env.get('TRADE_LIVE_BILLING_ENABLED')?.trim() === 'true';
    const billingActive = Boolean(
      stripeKey && (!isLiveKey || (settings.live_billing_enabled && envLiveFlag)),
    );

    const currentEndpoints = endpoints
      .filter((e) => e.is_active && e.included_in_current_report && e.category !== 'payment')
      .map((e) => ({ id: e.id, name: e.name, provider: e.provider, category: e.category }));

    const enhancedEndpoints = endpoints
      .filter((e) => e.included_in_enhanced_report && !e.included_in_current_report)
      .map((e) => ({
        id: e.id,
        name: e.name,
        provider: e.provider,
        category: e.category,
        active: e.is_active,
      }));

    return reply(
      {
        success: true,
        billing: {
          mode: isLiveKey ? 'live' : 'sandbox',
          checkoutEnabled: billingActive,
          currency: 'GBP',
          pricesExVat: true,
        },
        credits,
        reportTypes: [
          {
            id: 'current_comprehensive',
            name: 'Car AI Comprehensive Trade Report',
            available: true,
            creditsRequired: 1,
            includedFeeds: currentEndpoints,
          },
          {
            id: 'enhanced_future',
            name: 'Car AI Enhanced Trade Intelligence (Future)',
            available: false,
            creditsRequired: 1,
            pendingFeeds: enhancedEndpoints,
          },
        ],
        packages: packages.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          packageType: p.package_type,
          reportTier: p.report_tier,
          credits: p.credits,
          priceExVatPence: p.price_ex_vat_pence,
          pricePerReportExVatPence: Math.round(p.price_ex_vat_pence / Math.max(1, p.credits)),
          currency: p.currency,
          billingInterval: p.billing_interval,
          creditExpiryDays: p.credit_expiry_days,
          status: p.status,
          purchasable: Boolean(
            billingActive && p.status === 'approved' && p.is_purchasable && p.stripe_price_id,
          ),
        })),
        licensing: {
          downloadEnabled: Boolean(organisation.licensing_flags?.download_enabled),
          shareEnabled: Boolean(organisation.licensing_flags?.share_enabled),
          aiFollowupEnabled: Boolean(organisation.licensing_flags?.ai_followup_enabled),
          reuseEnabled: Boolean(organisation.licensing_flags?.reuse_enabled),
        },
      },
      200,
      { organisationId: orgId },
    );
  }

  // --------------------------------------------------------------------------
  // 5. IDENTIFY VEHICLE (Free DVLA/DVSA identification — 0 credits deducted!)
  // --------------------------------------------------------------------------
  if (action === 'identify_vehicle') {
    const scopeErr = requireScope('vehicles:identify', link);
    if (scopeErr) return fail(scopeErr, 403, 'SCOPE_DENIED', orgId);

    const normalised = normaliseVrm(body.vrm ?? '');
    if (!isValidUkVrm(normalised)) {
      return fail('Provide a valid UK vehicle registration mark (vrm).', 400, 'INVALID_VRM', orgId);
    }

    const [lookupRes, existingRes] = await Promise.all([
      fetch(`${cfg.supabaseUrl}/functions/v1/vehicle-lookup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: cfg.anonKey || cfg.serviceKey,
          'x-internal-trade-key': cfg.serviceKey,
        },
        body: JSON.stringify({ vrm: normalised }),
      }),
      fetch(
        `${cfg.supabaseUrl}/rest/v1/dealer_reports?organisation_id=eq.${encodeURIComponent(orgId)}&normalised_vrm=eq.${encodeURIComponent(normalised)}&status=in.(completed,partial)&select=id,status,created_at,completed_at&order=created_at.desc&limit=3`,
        { headers: dbHeaders },
      ),
    ]);

    const lookupData = (await lookupRes.json().catch(() => null)) as Record<string, unknown> | null;
    if (!lookupRes.ok || !lookupData) {
      return fail(
        (lookupData?.error as string | undefined) || 'Vehicle identification failed.',
        502,
        'IDENTIFY_FAILED',
        orgId,
      );
    }

    const existingReports = existingRes.ok
      ? ((await existingRes.json().catch(() => [])) as Array<Record<string, unknown>>)
      : [];

    return reply(
      {
        success: true,
        vrm: formatUkVrm(normalised),
        normalisedVrm: normalised,
        creditDeducted: false,
        vehicle: lookupData,
        existingDealershipReports: existingReports.map((r) => ({
          reportId: r.id,
          status: r.status,
          createdAt: r.created_at,
          completedAt: r.completed_at,
        })),
      },
      200,
      { organisationId: orgId, vrm: normalised },
    );
  }

  // --------------------------------------------------------------------------
  // 6. CREATE CHECKOUT (reuses central pricing, 40% margin floor & Stripe)
  // --------------------------------------------------------------------------
  if (action === 'create_checkout') {
    const scopeErr = requireScope('billing:checkout', link);
    if (scopeErr) return fail(scopeErr, 403, 'SCOPE_DENIED', orgId);

    const actorAuth = await authorizePartnerActor({
      organisation,
      partnerSlug: partner.slug,
      actor: body.actor,
      allowedRoles: ['owner', 'manager'],
    });
    if (!actorAuth.ok) return fail(actorAuth.message, actorAuth.status, actorAuth.code, orgId);

    const packageId = (body.packageId ?? '').trim();
    if (!packageId) return fail('packageId is required.', 400, 'PACKAGE_REQUIRED', orgId);

    const { settings, endpoints } = await fetchPricingConfig();
    const stripeSecret =
      Deno.env.get('STRIPE_TRADE_SECRET_KEY')?.trim() ||
      Deno.env.get('STRIPE_SECRET_KEY')?.trim();
    const isLiveKey = Boolean(
      stripeSecret && (stripeSecret.startsWith('sk_live_') || stripeSecret.startsWith('rk_live_')),
    );
    const envLiveFlag = Deno.env.get('TRADE_LIVE_BILLING_ENABLED')?.trim() === 'true';
    const isLiveBilling = isLiveKey && settings.live_billing_enabled && envLiveFlag;

    const defaultSuccess = `https://carintelligence.co.uk/trade/dashboard?checkout=success&package=${encodeURIComponent(packageId)}`;
    const defaultCancel = `https://carintelligence.co.uk/trade/dashboard?checkout=cancelled`;

    const validSuccess = validatePartnerRedirectUrl(
      body.successUrl,
      partner.allowed_redirect_origins,
      defaultSuccess,
      {
        sandboxRedirectOrigins: partner.sandbox_redirect_origins,
        isLiveBilling,
      },
    );
    if (!validSuccess.ok) return fail(validSuccess.error, 400, 'INVALID_REDIRECT_URL', orgId);

    const validCancel = validatePartnerRedirectUrl(
      body.cancelUrl,
      partner.allowed_redirect_origins,
      defaultCancel,
      {
        sandboxRedirectOrigins: partner.sandbox_redirect_origins,
        isLiveBilling,
      },
    );
    if (!validCancel.ok) return fail(validCancel.error, 400, 'INVALID_REDIRECT_URL', orgId);

    const pkgRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/trade_packages?id=eq.${encodeURIComponent(packageId)}&limit=1`,
      { headers: dbHeaders },
    );
    const pkgRows = pkgRes.ok ? ((await pkgRes.json().catch(() => [])) as TradePackageRow[]) : [];
    const pkg = pkgRows[0];
    if (!pkg) return fail('Trade package not found.', 404, 'PACKAGE_NOT_FOUND', orgId);

    if (pkg.status !== 'approved' || !pkg.is_purchasable || !pkg.founder_approved_at) {
      return fail(
        'This trade package is provisional and awaiting founder approval.',
        403,
        'PACKAGE_NOT_APPROVED',
        orgId,
      );
    }
    if (!pkg.stripe_price_id) {
      return fail(
        'This trade package does not have a Stripe Price ID configured yet.',
        503,
        'PRICE_NOT_CONFIGURED',
        orgId,
      );
    }

    const varCost = sumReportVariableCostPence(
      endpoints,
      pkg.report_tier,
      settings.default_vat_rate_bps,
    );
    const econ = calculateUnitEconomics({
      priceExVatPence: pkg.price_ex_vat_pence,
      credits: pkg.credits,
      variableCostPerReportPence: varCost,
      minMarginBps: settings.min_contribution_margin_bps,
    });
    if (!econ.meetsMarginFloor) {
      return fail(
        `Checkout blocked: package margin (${econ.marginPct}%) is below the minimum required threshold.`,
        409,
        'MARGIN_FLOOR_BLOCKED',
        orgId,
      );
    }

    if (!stripeSecret) {
      return fail('Stripe billing is not configured.', 503, 'BILLING_UNCONFIGURED', orgId);
    }

    if (isLiveKey && (!settings.live_billing_enabled || !envLiveFlag)) {
      return fail(
        'Trade live billing is currently paused (sandbox mode only until founder activates live billing).',
        503,
        'LIVE_BILLING_PAUSED',
        orgId,
      );
    }

    const mode = pkg.package_type === 'subscription' ? 'subscription' : 'payment';
    const form = new URLSearchParams();
    form.set('mode', mode);
    form.set('allow_promotion_codes', 'true');
    form.set('line_items[0][price]', pkg.stripe_price_id);
    form.set('line_items[0][quantity]', '1');
    form.set('success_url', validSuccess.url);
    form.set('cancel_url', validCancel.url);
    form.set('client_reference_id', orgId);
    form.set('metadata[context]', 'trade');
    form.set('metadata[organisation_id]', orgId);
    form.set('metadata[package_id]', pkg.id);
    form.set('metadata[package_type]', pkg.package_type);
    form.set('metadata[credits]', String(pkg.credits));
    form.set('metadata[expiry_days]', String(pkg.credit_expiry_days));
    form.set('metadata[price_ex_vat_pence]', String(pkg.price_ex_vat_pence));
    form.set('metadata[unit_estimated_cost_pence]', String(varCost));
    form.set('metadata[partner_slug]', partner.slug);
    form.set('metadata[external_dealer_id]', link.external_dealer_id);
    if (actorAuth.carAiUserId) {
      form.set('metadata[actor_user_id]', actorAuth.carAiUserId);
    }

    if (mode === 'payment') {
      form.set('invoice_creation[enabled]', 'true');
    } else {
      form.set('subscription_data[metadata][context]', 'trade');
      form.set('subscription_data[metadata][organisation_id]', orgId);
      form.set('subscription_data[metadata][package_id]', pkg.id);
      form.set('subscription_data[metadata][credits]', String(pkg.credits));
      form.set('subscription_data[metadata][expiry_days]', String(pkg.credit_expiry_days));
      form.set('subscription_data[metadata][price_ex_vat_pence]', String(pkg.price_ex_vat_pence));
      form.set('subscription_data[metadata][unit_estimated_cost_pence]', String(varCost));
      form.set('subscription_data[metadata][partner_slug]', partner.slug);
    }

    if (organisation.stripe_customer_id) {
      form.set('customer', organisation.stripe_customer_id);
    } else {
      form.set('customer_email', organisation.business_email);
    }

    const stripeHeaders: Record<string, string> = {
      Authorization: `Bearer ${stripeSecret}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    if (body.idempotencyKey && isValidIdempotencyKey(body.idempotencyKey)) {
      stripeHeaders['Idempotency-Key'] = `partner:${partner.slug}:${orgId}:${body.idempotencyKey.trim()}`;
    }

    const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: stripeHeaders,
      body: form.toString(),
    });
    const stripeJson = (await stripeRes.json().catch(() => null)) as {
      id?: string;
      url?: string;
      expires_at?: number;
      error?: { message?: string };
    } | null;

    if (!stripeRes.ok || !stripeJson?.url) {
      return fail(
        stripeJson?.error?.message || `Stripe returned HTTP ${stripeRes.status}`,
        502,
        'STRIPE_ERROR',
        orgId,
      );
    }

    return reply(
      {
        success: true,
        sessionId: stripeJson.id,
        checkoutUrl: stripeJson.url,
        expiresAt: stripeJson.expires_at
          ? new Date(stripeJson.expires_at * 1000).toISOString()
          : null,
        sandboxMode: !isLiveKey,
      },
      200,
      { organisationId: orgId, extra: { packageId, mode } },
    );
  }

  // --------------------------------------------------------------------------
  // 7. CREATE BILLING PORTAL SESSION
  // --------------------------------------------------------------------------
  if (action === 'create_billing_portal') {
    const scopeErr = requireScope('billing:checkout', link);
    if (scopeErr) return fail(scopeErr, 403, 'SCOPE_DENIED', orgId);

    const actorAuth = await authorizePartnerActor({
      organisation,
      partnerSlug: partner.slug,
      actor: body.actor,
      allowedRoles: ['owner', 'manager'],
    });
    if (!actorAuth.ok) return fail(actorAuth.message, actorAuth.status, actorAuth.code, orgId);

    const { settings } = await fetchPricingConfig();
    const stripeSecret =
      Deno.env.get('STRIPE_TRADE_SECRET_KEY')?.trim() ||
      Deno.env.get('STRIPE_SECRET_KEY')?.trim();
    const isLiveKey = Boolean(
      stripeSecret && (stripeSecret.startsWith('sk_live_') || stripeSecret.startsWith('rk_live_')),
    );
    const envLiveFlag = Deno.env.get('TRADE_LIVE_BILLING_ENABLED')?.trim() === 'true';
    const isLiveBilling = isLiveKey && settings.live_billing_enabled && envLiveFlag;

    const validReturn = validatePartnerRedirectUrl(
      body.returnUrl,
      partner.allowed_redirect_origins,
      'https://carintelligence.co.uk/trade/dashboard',
      {
        sandboxRedirectOrigins: partner.sandbox_redirect_origins,
        isLiveBilling,
      },
    );
    if (!validReturn.ok) return fail(validReturn.error, 400, 'INVALID_REDIRECT_URL', orgId);

    if (isLiveKey && (!settings.live_billing_enabled || !envLiveFlag)) {
      return fail(
        'Trade live billing is currently paused (sandbox mode only until founder activates live billing).',
        503,
        'LIVE_BILLING_PAUSED',
        orgId,
      );
    }

    if (!stripeSecret || !organisation.stripe_customer_id) {
      return fail(
        'No Stripe billing customer exists for this dealership yet.',
        400,
        'NO_STRIPE_CUSTOMER',
        orgId,
      );
    }

    const form = new URLSearchParams();
    form.set('customer', organisation.stripe_customer_id);
    form.set('return_url', validReturn.url);
    const pRes = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeSecret}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    const pJson = (await pRes.json().catch(() => null)) as {
      url?: string;
      error?: { message?: string };
    } | null;
    if (!pRes.ok || !pJson?.url) {
      return fail(
        pJson?.error?.message || 'Unable to open Stripe billing portal.',
        502,
        'STRIPE_ERROR',
        orgId,
      );
    }

    return reply({ success: true, portalUrl: pJson.url }, 200, { organisationId: orgId });
  }

  // Helper to upsert external vehicle <-> report association cleanly
  const upsertAssociation = async (params: {
    reportId: string;
    externalVehicleId?: string;
    externalRecordType?: string;
    externalReference?: string;
    idempotencyKey?: string;
    externalMetadata?: Record<string, unknown>;
    actor: { externalUserId: string | null; email: string | null };
  }) => {
    const extVehId = (params.externalVehicleId ?? '').trim().slice(0, 120);
    if (!extVehId) return;
    const recType = (params.externalRecordType ?? 'vehicle').trim().slice(0, 40) || 'vehicle';

    await fetch(
      `${cfg.supabaseUrl}/rest/v1/integration_report_associations?on_conflict=partner_client_id,organisation_id,report_id,external_vehicle_id,external_record_type`,
      {
        method: 'POST',
        headers: { ...dbHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          partner_client_id: partner.id,
          organisation_id: orgId,
          report_id: params.reportId,
          external_dealer_id: link.external_dealer_id,
          external_vehicle_id: extVehId,
          external_record_type: recType,
          external_reference: params.externalReference?.trim().slice(0, 120) || null,
          idempotency_key: params.idempotencyKey?.trim().slice(0, 120) || null,
          external_actor_id: params.actor.externalUserId,
          external_actor_email: params.actor.email,
          external_metadata: params.externalMetadata ?? {},
        }),
      },
    ).catch(() => {});
  };

  const fetchAssociationsForReport = async (reportId: string) => {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/integration_report_associations?partner_client_id=eq.${encodeURIComponent(partner.id)}&organisation_id=eq.${encodeURIComponent(orgId)}&report_id=eq.${encodeURIComponent(reportId)}&order=created_at.desc`,
      { headers: dbHeaders },
    );
    return res.ok ? ((await res.json().catch(() => [])) as Array<Record<string, unknown>>) : [];
  };

  // --------------------------------------------------------------------------
  // 8. GENERATE PAID REPORT (Strictly optional, 3-layer duplicate prevention)
  // --------------------------------------------------------------------------
  if (action === 'generate_report') {
    const scopeErr = requireScope('reports:generate', link);
    if (scopeErr) return fail(scopeErr, 403, 'SCOPE_DENIED', orgId);

    const actorAuth = await authorizePartnerActor({
      organisation,
      partnerSlug: partner.slug,
      actor: body.actor,
      allowedRoles: ['owner', 'manager', 'buyer'],
    });
    if (!actorAuth.ok) return fail(actorAuth.message, actorAuth.status, actorAuth.code, orgId);

    const normalised = normaliseVrm(body.vrm ?? '');
    if (!isValidUkVrm(normalised)) {
      return fail('Provide a valid UK vehicle registration mark (vrm).', 400, 'INVALID_VRM', orgId);
    }

    const idemKey = (body.idempotencyKey ?? req.headers.get('idempotency-key') ?? '').trim();
    if (!isValidIdempotencyKey(idemKey)) {
      return fail(
        'A unique idempotencyKey (8–120 chars, alphanumeric/._-:) is required to prevent duplicate charges.',
        400,
        'IDEMPOTENCY_KEY_REQUIRED',
        orgId,
      );
    }

    // Layer 1: Exact idempotencyKey match on partner associations
    const idemAssocRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/integration_report_associations?partner_client_id=eq.${encodeURIComponent(partner.id)}&organisation_id=eq.${encodeURIComponent(orgId)}&idempotency_key=eq.${encodeURIComponent(idemKey)}&limit=1`,
      { headers: dbHeaders },
    );
    const idemRows = idemAssocRes.ok
      ? ((await idemAssocRes.json().catch(() => [])) as Array<{ report_id: string }>)
      : [];

    if (idemRows[0]?.report_id) {
      const repRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/dealer_reports?id=eq.${encodeURIComponent(idemRows[0].report_id)}&organisation_id=eq.${encodeURIComponent(orgId)}&limit=1`,
        { headers: dbHeaders },
      );
      const repRows = repRes.ok
        ? ((await repRes.json().catch(() => [])) as Array<Record<string, unknown>>)
        : [];
      if (repRows[0]) {
        const assocs = await fetchAssociationsForReport(String(repRows[0].id));
        const credits = await fetchActiveCreditSummary();
        return reply(
          {
            success: true,
            deduplicated: true,
            reusedRecentReport: false,
            creditDeducted: false,
            creditsRemaining: credits.availableCredits,
            report: projectReportForPartner(repRows[0], organisation.licensing_flags, assocs),
          },
          200,
          {
            organisationId: orgId,
            vrm: normalised,
            reportId: String(repRows[0].id),
            idempotencyKey: idemKey,
            extra: { deduplicated: true },
          },
        );
      }
    }

    // Layer 2: Recent completed/partial report reuse window (default 24h unless forceNew=true)
    const reuseHours =
      typeof body.reuseRecentHours === 'number' && Number.isFinite(body.reuseRecentHours)
        ? Math.min(168, Math.max(0, Math.round(body.reuseRecentHours)))
        : 24;

    if (!body.forceNew && reuseHours > 0) {
      const cutoffIso = new Date(Date.now() - reuseHours * 60 * 60 * 1000).toISOString();
      const recentRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/dealer_reports?organisation_id=eq.${encodeURIComponent(orgId)}&normalised_vrm=eq.${encodeURIComponent(normalised)}&status=in.(completed,partial)&created_at=gte.${encodeURIComponent(cutoffIso)}&order=created_at.desc&limit=1`,
        { headers: dbHeaders },
      );
      const recentRows = recentRes.ok
        ? ((await recentRes.json().catch(() => [])) as Array<Record<string, unknown>>)
        : [];
      if (recentRows[0]) {
        const existingId = String(recentRows[0].id);
        await upsertAssociation({
          reportId: existingId,
          externalVehicleId: body.externalVehicleId,
          externalRecordType: body.externalRecordType,
          externalReference: body.externalReference,
          idempotencyKey: idemKey,
          externalMetadata: body.externalMetadata,
          actor: { externalUserId: actorAuth.externalUserId, email: actorAuth.email },
        });
        const assocs = await fetchAssociationsForReport(existingId);
        const credits = await fetchActiveCreditSummary();
        return reply(
          {
            success: true,
            deduplicated: false,
            reusedRecentReport: true,
            reuseWindowHours: reuseHours,
            creditDeducted: false,
            creditsRemaining: credits.availableCredits,
            report: projectReportForPartner(recentRows[0], organisation.licensing_flags, assocs),
          },
          200,
          {
            organisationId: orgId,
            vrm: normalised,
            reportId: existingId,
            idempotencyKey: idemKey,
            extra: { reusedRecentReport: true, reuseHours },
          },
        );
      }
    }

    // Layer 3: Delegate to single authoritative `trade-report` engine with scoped idempotent requestId
    const scopedRequestId = `partner:${partner.slug}:${orgId}:${idemKey}`.slice(0, 120);
    const genRes = await fetch(`${cfg.supabaseUrl}/functions/v1/trade-report`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.anonKey || cfg.serviceKey,
        'x-internal-trade-key': cfg.serviceKey,
      },
      body: JSON.stringify({
        action: 'generate',
        vrm: normalised,
        requestId: scopedRequestId,
        internalOrganisationId: orgId,
        internalActorUserId: actorAuth.carAiUserId ?? organisation.applicant_user_id,
      }),
    });

    const genJson = (await genRes.json().catch(() => null)) as {
      success?: boolean;
      duplicate?: boolean;
      reportId?: string;
      balanceAfter?: number;
      error?: string;
    } | null;

    if (!genRes.ok || !genJson?.success || !genJson.reportId) {
      return fail(
        genJson?.error || `Report generation failed (HTTP ${genRes.status}).`,
        genRes.status >= 400 && genRes.status < 600 ? genRes.status : 502,
        genRes.status === 402 ? 'INSUFFICIENT_CREDITS' : 'REPORT_GENERATION_FAILED',
        orgId,
      );
    }

    const createdReportId = genJson.reportId;

    await upsertAssociation({
      reportId: createdReportId,
      externalVehicleId: body.externalVehicleId ?? normalised,
      externalRecordType: body.externalRecordType,
      externalReference: body.externalReference,
      idempotencyKey: idemKey,
      externalMetadata: body.externalMetadata,
      actor: { externalUserId: actorAuth.externalUserId, email: actorAuth.email },
    });

    const repRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_reports?id=eq.${encodeURIComponent(createdReportId)}&organisation_id=eq.${encodeURIComponent(orgId)}&limit=1`,
      { headers: dbHeaders },
    );
    const repRows = repRes.ok
      ? ((await repRes.json().catch(() => [])) as Array<Record<string, unknown>>)
      : [];
    const assocs = await fetchAssociationsForReport(createdReportId);

    return reply(
      {
        success: true,
        deduplicated: Boolean(genJson.duplicate),
        reusedRecentReport: false,
        creditDeducted: !genJson.duplicate,
        creditsRemaining: genJson.balanceAfter ?? null,
        report: repRows[0]
          ? projectReportForPartner(repRows[0], organisation.licensing_flags, assocs)
          : { reportId: createdReportId },
      },
      200,
      {
        organisationId: orgId,
        vrm: normalised,
        reportId: createdReportId,
        idempotencyKey: idemKey,
        extra: { creditDeducted: !genJson.duplicate },
      },
    );
  }

  // --------------------------------------------------------------------------
  // 9. GET REPORT (strictly scoped to linked organisation)
  // --------------------------------------------------------------------------
  if (action === 'get_report') {
    const scopeErr = requireScope('reports:read', link);
    if (scopeErr) return fail(scopeErr, 403, 'SCOPE_DENIED', orgId);

    const reportId = (body.reportId ?? pathParams.reportId ?? url.searchParams.get('reportId') ?? '').trim();
    if (!reportId) return fail('reportId is required.', 400, 'REPORT_ID_REQUIRED', orgId);

    const repRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_reports?id=eq.${encodeURIComponent(reportId)}&organisation_id=eq.${encodeURIComponent(orgId)}&limit=1`,
      { headers: dbHeaders },
    );
    const repRows = repRes.ok
      ? ((await repRes.json().catch(() => [])) as Array<Record<string, unknown>>)
      : [];
    if (!repRows[0]) {
      return fail('Report not found for this dealership.', 404, 'REPORT_NOT_FOUND', orgId);
    }

    const assocs = await fetchAssociationsForReport(reportId);
    return reply(
      {
        success: true,
        report: projectReportForPartner(repRows[0], organisation.licensing_flags, assocs),
      },
      200,
      { organisationId: orgId, reportId, vrm: String(repRows[0].normalised_vrm ?? '') },
    );
  }

  // --------------------------------------------------------------------------
  // 10. LIST REPORTS (filter by vrm, externalVehicleId, status)
  // --------------------------------------------------------------------------
  if (action === 'list_reports') {
    const scopeErr = requireScope('reports:read', link);
    if (scopeErr) return fail(scopeErr, 403, 'SCOPE_DENIED', orgId);

    const limit = Math.min(
      100,
      Math.max(1, Number(body.limit ?? url.searchParams.get('limit') ?? 25) || 25),
    );
    const extVehId = (body.externalVehicleId ?? url.searchParams.get('externalVehicleId') ?? '').trim();
    const rawVrm = (body.vrm ?? url.searchParams.get('vrm') ?? '').trim();
    const statusFilter = (body.status ?? url.searchParams.get('status') ?? '').trim();

    let reportIdsFilter: string[] | null = null;
    if (extVehId) {
      const assocRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/integration_report_associations?partner_client_id=eq.${encodeURIComponent(partner.id)}&organisation_id=eq.${encodeURIComponent(orgId)}&external_vehicle_id=eq.${encodeURIComponent(extVehId)}&select=report_id&order=created_at.desc&limit=${limit}`,
        { headers: dbHeaders },
      );
      const assocRows = assocRes.ok
        ? ((await assocRes.json().catch(() => [])) as Array<{ report_id: string }>)
        : [];
      reportIdsFilter = Array.from(new Set(assocRows.map((a) => a.report_id)));
      if (reportIdsFilter.length === 0) {
        return reply({ success: true, reports: [] }, 200, { organisationId: orgId });
      }
    }

    let query = `${cfg.supabaseUrl}/rest/v1/dealer_reports?organisation_id=eq.${encodeURIComponent(orgId)}&select=id,vrm,normalised_vrm,make,model,year_of_manufacture,status,provider_errors,created_at,completed_at&order=created_at.desc&limit=${limit}`;
    if (reportIdsFilter) {
      query += `&id=in.(${reportIdsFilter.map((id) => encodeURIComponent(id)).join(',')})`;
    }
    if (rawVrm) {
      query += `&normalised_vrm=eq.${encodeURIComponent(normaliseVrm(rawVrm))}`;
    }
    if (statusFilter && ['pending', 'completed', 'partial', 'failed'].includes(statusFilter)) {
      query += `&status=eq.${encodeURIComponent(statusFilter)}`;
    }

    const repRes = await fetch(query, { headers: dbHeaders });
    const rows = repRes.ok
      ? ((await repRes.json().catch(() => [])) as Array<Record<string, unknown>>)
      : [];

    const reportIds = rows.map((r) => String(r.id));
    let assocMap = new Map<string, Array<Record<string, unknown>>>();
    if (reportIds.length > 0) {
      const aRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/integration_report_associations?partner_client_id=eq.${encodeURIComponent(partner.id)}&organisation_id=eq.${encodeURIComponent(orgId)}&report_id=in.(${reportIds.map((id) => encodeURIComponent(id)).join(',')})&order=created_at.desc`,
        { headers: dbHeaders },
      );
      const aRows = aRes.ok
        ? ((await aRes.json().catch(() => [])) as Array<Record<string, unknown>>)
        : [];
      assocMap = new Map();
      for (const a of aRows) {
        const rid = String(a.report_id);
        const list = assocMap.get(rid) ?? [];
        list.push(a);
        assocMap.set(rid, list);
      }
    }

    return reply(
      {
        success: true,
        reports: rows.map((r) => ({
          reportId: r.id,
          vrm: r.vrm,
          normalisedVrm: r.normalised_vrm,
          make: r.make ?? null,
          model: r.model ?? null,
          yearOfManufacture: r.year_of_manufacture ?? null,
          status: r.status,
          providerErrors: Array.isArray(r.provider_errors) ? r.provider_errors : [],
          createdAt: r.created_at,
          completedAt: r.completed_at ?? null,
          associations: (assocMap.get(String(r.id)) ?? []).map((a) => ({
            externalVehicleId: a.external_vehicle_id,
            externalRecordType: a.external_record_type,
            externalReference: a.external_reference ?? null,
            associatedAt: a.created_at,
          })),
        })),
      },
      200,
      { organisationId: orgId },
    );
  }

  // --------------------------------------------------------------------------
  // 11. ASSOCIATE EXISTING REPORT WITH EXTERNAL DEALERSHIP VEHICLE RECORD
  // --------------------------------------------------------------------------
  if (action === 'associate_report') {
    const scopeErr = requireScope('reports:read', link);
    if (scopeErr) return fail(scopeErr, 403, 'SCOPE_DENIED', orgId);

    const actorAuth = await authorizePartnerActor({
      organisation,
      partnerSlug: partner.slug,
      actor: body.actor,
      allowedRoles: ['owner', 'manager', 'buyer'],
    });
    if (!actorAuth.ok) return fail(actorAuth.message, actorAuth.status, actorAuth.code, orgId);

    const reportId = (body.reportId ?? pathParams.reportId ?? '').trim();
    const extVehId = (body.externalVehicleId ?? '').trim();
    if (!reportId || !extVehId) {
      return fail(
        'Both reportId and externalVehicleId are required.',
        400,
        'ASSOCIATION_FIELDS_REQUIRED',
        orgId,
      );
    }

    const repRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_reports?id=eq.${encodeURIComponent(reportId)}&organisation_id=eq.${encodeURIComponent(orgId)}&select=id,normalised_vrm&limit=1`,
      { headers: dbHeaders },
    );
    const repRows = repRes.ok
      ? ((await repRes.json().catch(() => [])) as Array<{ id: string; normalised_vrm: string }>)
      : [];
    if (!repRows[0]) {
      return fail('Report not found for this dealership.', 404, 'REPORT_NOT_FOUND', orgId);
    }

    await upsertAssociation({
      reportId,
      externalVehicleId: extVehId,
      externalRecordType: body.externalRecordType,
      externalReference: body.externalReference,
      externalMetadata: body.externalMetadata,
      actor: { externalUserId: actorAuth.externalUserId, email: actorAuth.email },
    });

    const assocs = await fetchAssociationsForReport(reportId);
    return reply(
      {
        success: true,
        reportId,
        associations: assocs.map((a) => ({
          externalVehicleId: a.external_vehicle_id,
          externalRecordType: a.external_record_type,
          externalReference: a.external_reference ?? null,
          associatedAt: a.created_at,
        })),
      },
      200,
      { organisationId: orgId, reportId, vrm: repRows[0].normalised_vrm },
    );
  }

  return fail('Unsupported partner action.', 400, 'UNSUPPORTED_ACTION', orgId);
});
