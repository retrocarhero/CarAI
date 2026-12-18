import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig } from '../_shared/auth.ts';
import {
  appendDealerAuditLog,
  calculateUnitEconomics,
  effectiveEndpointCostGbpPence,
  fetchPricingConfig,
  lookupCompaniesHouse,
  requireAdminUser,
  sumReportVariableCostPence,
  type DealerVerificationStatus,
  type TradePackageRow,
} from '../_shared/trade.ts';

interface AdminBody {
  action?:
    | 'applications'
    | 'review_decision'
    | 'recheck_companies_house'
    | 'pricing_and_costs'
    | 'update_endpoint_cost'
    | 'update_package'
    | 'update_settings'
    | 'profitability';
  statusFilter?: string;
  organisationId?: string;
  newStatus?: DealerVerificationStatus;
  reason?: string;
  endpointId?: string;
  estimatedCostPence?: number;
  actualCostPence?: number | null;
  costBasis?: 'estimated' | 'actual';
  includedInCurrent?: boolean;
  includedInEnhanced?: boolean;
  packageId?: string;
  priceExVatPence?: number;
  credits?: number;
  creditExpiryDays?: number;
  stripePriceId?: string | null;
  packageStatus?: 'provisional' | 'approved' | 'archived';
  isPurchasable?: boolean;
  minMarginBps?: number;
  defaultBundleExpiryDays?: number;
  defaultSubscriptionExpiryDays?: number;
  defaultVatRateBps?: number;
  liveBillingEnabled?: boolean;
}

const VALID_STATUSES = new Set<DealerVerificationStatus>([
  'unverified',
  'pending_review',
  'further_info_required',
  'approved',
  'rejected',
  'suspended',
]);

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const admin = await requireAdminUser(req);
  if (!admin.ok) return errorResponse(admin.message, admin.status);

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return errorResponse('Database configuration unavailable.', 500);

  let body: AdminBody = {};
  try {
    body = (await req.json()) as AdminBody;
  } catch {
    body = {};
  }

  const headers = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
  };

  if (body.action === 'applications') {
    const filter =
      body.statusFilter && VALID_STATUSES.has(body.statusFilter as DealerVerificationStatus)
        ? `&verification_status=eq.${encodeURIComponent(body.statusFilter)}`
        : '';
    const [orgsRes, logsRes] = await Promise.all([
      fetch(
        `${cfg.supabaseUrl}/rest/v1/dealer_organisations?order=created_at.desc&limit=100${filter}`,
        { headers },
      ),
      fetch(
        `${cfg.supabaseUrl}/rest/v1/dealer_approval_audit_logs?order=created_at.desc&limit=100`,
        { headers },
      ),
    ]);
    return jsonResponse({
      success: true,
      applications: orgsRes.ok ? await orgsRes.json().catch(() => []) : [],
      auditLogs: logsRes.ok ? await logsRes.json().catch(() => []) : [],
    });
  }

  if (body.action === 'review_decision') {
    const orgId = (body.organisationId ?? '').trim();
    const newStatus = body.newStatus;
    const reason = (body.reason ?? '').trim();
    if (!orgId) return errorResponse('organisationId is required.', 400);
    if (!newStatus || !VALID_STATUSES.has(newStatus)) {
      return errorResponse('Invalid verification status.', 400);
    }
    if (!reason) return errorResponse('Provide a short audit reason for this decision.', 400);

    const curRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_organisations?select=verification_status&id=eq.${encodeURIComponent(orgId)}&limit=1`,
      { headers },
    );
    const curRows = curRes.ok ? ((await curRes.json().catch(() => [])) as Array<{ verification_status: string }>) : [];
    if (!curRows[0]) return errorResponse('Dealer organisation not found.', 404);
    const prevStatus = curRows[0].verification_status;

    await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_organisations?id=eq.${encodeURIComponent(orgId)}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        verification_status: newStatus,
        status_reason: reason.slice(0, 500),
        updated_at: new Date().toISOString(),
      }),
    });

    await appendDealerAuditLog({
      organisationId: orgId,
      actorUserId: admin.user.id,
      actorEmail: admin.user.email,
      action: 'status_changed',
      previousStatus: prevStatus,
      newStatus,
      reason,
    });

    return jsonResponse({ success: true, previousStatus: prevStatus, newStatus });
  }

  if (body.action === 'recheck_companies_house') {
    const orgId = (body.organisationId ?? '').trim();
    if (!orgId) return errorResponse('organisationId is required.', 400);
    const curRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_organisations?select=normalised_company_number&id=eq.${encodeURIComponent(orgId)}&limit=1`,
      { headers },
    );
    const rows = curRes.ok ? ((await curRes.json().catch(() => [])) as Array<{ normalised_company_number: string | null }>) : [];
    const num = rows[0]?.normalised_company_number;
    if (!num) return errorResponse('This applicant has no company number recorded.', 400);
    const ch = await lookupCompaniesHouse(num);
    await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_organisations?id=eq.${encodeURIComponent(orgId)}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        companies_house_data: ch,
        companies_house_checked_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
    });
    return jsonResponse({ success: true, companiesHouse: ch });
  }

  if (body.action === 'pricing_and_costs') {
    const [{ settings, endpoints }, pkgRes] = await Promise.all([
      fetchPricingConfig(),
      fetch(`${cfg.supabaseUrl}/rest/v1/trade_packages?order=sort_order.asc`, { headers }),
    ]);
    const packages = pkgRes.ok ? ((await pkgRes.json().catch(() => [])) as TradePackageRow[]) : [];
    const currentCostPence = sumReportVariableCostPence(endpoints, 'current_comprehensive', settings.default_vat_rate_bps);
    const enhancedCostPence = sumReportVariableCostPence(endpoints, 'enhanced_future', settings.default_vat_rate_bps);

    const enrichedPackages = packages.map((pkg) => {
      const costPence = pkg.report_tier === 'enhanced_future' ? enhancedCostPence : currentCostPence;
      return {
        ...pkg,
        economics: calculateUnitEconomics({
          priceExVatPence: pkg.price_ex_vat_pence,
          credits: pkg.credits,
          variableCostPerReportPence: costPence,
          minMarginBps: settings.min_contribution_margin_bps,
        }),
        enhancedEconomics: calculateUnitEconomics({
          priceExVatPence: pkg.price_ex_vat_pence,
          credits: pkg.credits,
          variableCostPerReportPence: enhancedCostPence,
          minMarginBps: settings.min_contribution_margin_bps,
        }),
      };
    });

    return jsonResponse({
      success: true,
      settings,
      currentCostPence,
      enhancedCostPence,
      endpoints: endpoints.map((e) => ({
        ...e,
        effective_cost_gbp_pence: effectiveEndpointCostGbpPence(e, settings.default_vat_rate_bps),
      })),
      packages: enrichedPackages,
    });
  }

  if (body.action === 'update_endpoint_cost') {
    const epId = (body.endpointId ?? '').trim();
    if (!epId) return errorResponse('endpointId is required.', 400);
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof body.estimatedCostPence === 'number' && body.estimatedCostPence >= 0) {
      patch.estimated_cost_pence = Math.round(body.estimatedCostPence);
    }
    if (body.actualCostPence === null || (typeof body.actualCostPence === 'number' && body.actualCostPence >= 0)) {
      patch.actual_cost_pence = body.actualCostPence === null ? null : Math.round(body.actualCostPence);
    }
    if (body.costBasis === 'estimated' || body.costBasis === 'actual') {
      patch.cost_basis = body.costBasis;
    }
    if (typeof body.includedInCurrent === 'boolean') {
      patch.included_in_current_report = body.includedInCurrent;
    }
    if (typeof body.includedInEnhanced === 'boolean') {
      patch.included_in_enhanced_report = body.includedInEnhanced;
    }
    await fetch(`${cfg.supabaseUrl}/rest/v1/report_endpoint_costs?id=eq.${encodeURIComponent(epId)}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify(patch),
    });
    await appendDealerAuditLog({
      actorUserId: admin.user.id,
      actorEmail: admin.user.email,
      action: 'endpoint_cost_updated',
      metadata: { endpointId: epId, patch },
    });
    return jsonResponse({ success: true });
  }

  if (body.action === 'update_package') {
    const pkgId = (body.packageId ?? '').trim();
    if (!pkgId) return errorResponse('packageId is required.', 400);
    const [{ settings, endpoints }, pkgRes] = await Promise.all([
      fetchPricingConfig(),
      fetch(`${cfg.supabaseUrl}/rest/v1/trade_packages?id=eq.${encodeURIComponent(pkgId)}&limit=1`, { headers }),
    ]);
    const rows = pkgRes.ok ? ((await pkgRes.json().catch(() => [])) as TradePackageRow[]) : [];
    const cur = rows[0];
    if (!cur) return errorResponse('Package not found.', 404);

    const nextPrice = typeof body.priceExVatPence === 'number' ? Math.round(body.priceExVatPence) : cur.price_ex_vat_pence;
    const nextCredits = typeof body.credits === 'number' ? Math.round(body.credits) : cur.credits;
    const nextStatus = body.packageStatus ?? cur.status;
    const nextPurchasable = typeof body.isPurchasable === 'boolean' ? body.isPurchasable : cur.is_purchasable;
    const varCost = sumReportVariableCostPence(endpoints, cur.report_tier, settings.default_vat_rate_bps);
    const econ = calculateUnitEconomics({
      priceExVatPence: nextPrice,
      credits: nextCredits,
      variableCostPerReportPence: varCost,
      minMarginBps: settings.min_contribution_margin_bps,
    });

    // Block approving/publishing a package below the minimum contribution margin floor
    if ((nextStatus === 'approved' || nextPurchasable) && !econ.meetsMarginFloor) {
      return errorResponse(
        `Cannot approve/publish "${cur.name}": margin is ${econ.marginPct}%, below the ${(settings.min_contribution_margin_bps / 100).toFixed(0)}% floor (minimum price £${((econ.minAllowedPricePerReportPence * nextCredits) / 100).toFixed(2)} ex VAT).`,
        409,
      );
    }

    const patch: Record<string, unknown> = {
      price_ex_vat_pence: nextPrice,
      credits: nextCredits,
      status: nextStatus,
      is_purchasable: nextPurchasable,
      updated_at: new Date().toISOString(),
    };
    if (typeof body.creditExpiryDays === 'number' && body.creditExpiryDays >= 1) {
      patch.credit_expiry_days = Math.round(body.creditExpiryDays);
    }
    if (body.stripePriceId !== undefined) {
      patch.stripe_price_id = body.stripePriceId ? body.stripePriceId.trim() : null;
    }
    if (nextStatus === 'approved' && !cur.founder_approved_at) {
      patch.founder_approved_at = new Date().toISOString();
      patch.founder_approved_by = admin.user.id;
    }

    await fetch(`${cfg.supabaseUrl}/rest/v1/trade_packages?id=eq.${encodeURIComponent(pkgId)}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify(patch),
    });
    await appendDealerAuditLog({
      actorUserId: admin.user.id,
      actorEmail: admin.user.email,
      action: 'trade_package_updated',
      metadata: { packageId: pkgId, patch, marginPct: econ.marginPct },
    });
    return jsonResponse({ success: true, economics: econ });
  }

  if (body.action === 'update_settings') {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof body.minMarginBps === 'number') patch.min_contribution_margin_bps = Math.round(body.minMarginBps);
    if (typeof body.defaultBundleExpiryDays === 'number') patch.default_bundle_expiry_days = Math.round(body.defaultBundleExpiryDays);
    if (typeof body.defaultSubscriptionExpiryDays === 'number') patch.default_subscription_expiry_days = Math.round(body.defaultSubscriptionExpiryDays);
    if (typeof body.defaultVatRateBps === 'number') patch.default_vat_rate_bps = Math.round(body.defaultVatRateBps);
    if (typeof body.liveBillingEnabled === 'boolean') patch.live_billing_enabled = body.liveBillingEnabled;

    await fetch(`${cfg.supabaseUrl}/rest/v1/trade_pricing_settings?id=eq.1`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify(patch),
    });
    await appendDealerAuditLog({
      actorUserId: admin.user.id,
      actorEmail: admin.user.email,
      action: 'trade_settings_updated',
      metadata: patch,
    });
    return jsonResponse({ success: true });
  }

  if (body.action === 'profitability') {
    const [orgsRes, batchesRes, reportsRes, pkgRes, apiRes] = await Promise.all([
      fetch(`${cfg.supabaseUrl}/rest/v1/dealer_organisations?select=id,legal_name,verification_status,stripe_subscription_status,active_package_id`, { headers }),
      fetch(`${cfg.supabaseUrl}/rest/v1/dealer_credit_batches?select=credits_granted,credits_remaining`, { headers }),
      fetch(`${cfg.supabaseUrl}/rest/v1/dealer_reports?select=organisation_id,package_id,status,revenue_ex_vat_pence,estimated_cost_pence,actual_cost_pence&limit=2000`, { headers }),
      fetch(`${cfg.supabaseUrl}/rest/v1/trade_packages?select=id,name,package_type,price_ex_vat_pence`, { headers }),
      fetch(`${cfg.supabaseUrl}/rest/v1/api_usage_logs?select=provider,est_cost_pence&order=created_at.desc&limit=5000`, { headers }),
    ]);

    const orgs = orgsRes.ok ? ((await orgsRes.json().catch(() => [])) as Array<{ id: string; legal_name: string; verification_status: string; stripe_subscription_status: string | null; active_package_id: string | null }>) : [];
    const batches = batchesRes.ok ? ((await batchesRes.json().catch(() => [])) as Array<{ credits_granted: number; credits_remaining: number }>) : [];
    const reports = reportsRes.ok ? ((await reportsRes.json().catch(() => [])) as Array<{ organisation_id: string; package_id: string | null; status: string; revenue_ex_vat_pence: number; estimated_cost_pence: number; actual_cost_pence: number | null }>) : [];
    const packages = pkgRes.ok ? ((await pkgRes.json().catch(() => [])) as Array<{ id: string; name: string; package_type: string; price_ex_vat_pence: number }>) : [];
    const apiLogs = apiRes.ok ? ((await apiRes.json().catch(() => [])) as Array<{ provider: string; est_cost_pence: number }>) : [];

    const pkgMap = new Map(packages.map((p) => [p.id, p]));
    const orgMap = new Map(orgs.map((o) => [o.id, o]));

    const verifiedDealers = orgs.filter((o) => o.verification_status === 'approved').length;
    const pendingDealers = orgs.filter((o) => o.verification_status === 'pending_review').length;
    const activeSubs = orgs.filter((o) => o.stripe_subscription_status === 'active' || o.stripe_subscription_status === 'trialing');
    const mrrExVatPence = activeSubs.reduce((sum, o) => sum + (pkgMap.get(o.active_package_id ?? '')?.price_ex_vat_pence ?? 0), 0);

    const creditsPurchased = batches.reduce((s, b) => s + b.credits_granted, 0);
    const creditsRemaining = batches.reduce((s, b) => s + b.credits_remaining, 0);
    const creditsConsumed = Math.max(0, creditsPurchased - creditsRemaining);

    const completedReports = reports.filter((r) => r.status === 'completed' || r.status === 'partial');
    const failedReports = reports.filter((r) => r.status === 'failed').length;
    const totalRevenuePence = completedReports.reduce((s, r) => s + (r.revenue_ex_vat_pence ?? 0), 0);
    const totalEstCostPence = completedReports.reduce((s, r) => s + (r.estimated_cost_pence ?? 0), 0);
    const totalActualCostPence = completedReports.reduce((s, r) => s + (r.actual_cost_pence ?? r.estimated_cost_pence ?? 0), 0);

    const byPackage = new Map<string, { name: string; reports: number; revenuePence: number; costPence: number }>();
    const byDealer = new Map<string, { name: string; reports: number; revenuePence: number; costPence: number }>();
    for (const r of completedReports) {
      const pKey = r.package_id ?? 'unassigned';
      const pEntry = byPackage.get(pKey) ?? { name: pkgMap.get(pKey)?.name ?? 'Unassigned', reports: 0, revenuePence: 0, costPence: 0 };
      pEntry.reports += 1;
      pEntry.revenuePence += r.revenue_ex_vat_pence ?? 0;
      pEntry.costPence += r.actual_cost_pence ?? r.estimated_cost_pence ?? 0;
      byPackage.set(pKey, pEntry);

      const dEntry = byDealer.get(r.organisation_id) ?? { name: orgMap.get(r.organisation_id)?.legal_name ?? r.organisation_id, reports: 0, revenuePence: 0, costPence: 0 };
      dEntry.reports += 1;
      dEntry.revenuePence += r.revenue_ex_vat_pence ?? 0;
      dEntry.costPence += r.actual_cost_pence ?? r.estimated_cost_pence ?? 0;
      byDealer.set(r.organisation_id, dEntry);
    }

    const bySupplier = new Map<string, { provider: string; calls: number; estCostPence: number }>();
    for (const log of apiLogs) {
      const sEntry = bySupplier.get(log.provider) ?? { provider: log.provider, calls: 0, estCostPence: 0 };
      sEntry.calls += 1;
      sEntry.estCostPence += Number(log.est_cost_pence ?? 0);
      bySupplier.set(log.provider, sEntry);
    }

    return jsonResponse({
      success: true,
      summary: {
        verifiedDealers,
        pendingDealers,
        activeSubscriptions: activeSubs.length,
        mrrExVatPence,
        creditsPurchased,
        creditsConsumed,
        creditsRemaining,
        completedReports: completedReports.length,
        failedReports,
        totalRevenuePence,
        totalEstCostPence,
        totalActualCostPence,
        totalContributionPence: totalRevenuePence - totalActualCostPence,
        avgRevenuePerReportPence: completedReports.length ? Math.round(totalRevenuePence / completedReports.length) : 0,
        avgCostPerReportPence: completedReports.length ? Math.round(totalActualCostPence / completedReports.length) : 0,
      },
      byPackage: Array.from(byPackage.values()),
      byDealer: Array.from(byDealer.values()),
      bySupplier: Array.from(bySupplier.values()),
    });
  }

  return errorResponse('Unsupported admin action.', 400);
});
