import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig } from '../_shared/auth.ts';
import {
  calculateUnitEconomics,
  fetchPricingConfig,
  requireApprovedDealerMember,
  sumReportVariableCostPence,
  type TradePackageRow,
} from '../_shared/trade.ts';

interface TradeCheckoutRequest {
  packageId?: string;
}

/**
 * B2B Trade Stripe Checkout session creator.
 * Strictly enforces:
 *  1. Approved dealer organisation + owner/manager role
 *  2. Centrally configured package is founder-approved (`status='approved'`, `is_purchasable=true`)
 *  3. Package meets minimum contribution margin floor (default 40%)
 *  4. Live Stripe keys (`sk_live_` / `rk_live_`) are BLOCKED unless BOTH
 *     `trade_pricing_settings.live_billing_enabled` AND `TRADE_LIVE_BILLING_ENABLED=true` are set.
 */
Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const dealer = await requireApprovedDealerMember(req, ['owner', 'manager']);
  if (!dealer.ok) return errorResponse(dealer.message, dealer.status);

  let body: TradeCheckoutRequest;
  try {
    body = (await req.json()) as TradeCheckoutRequest;
  } catch {
    return errorResponse('Invalid JSON request body.', 400);
  }

  const packageId = (body.packageId ?? '').trim();
  if (!packageId) return errorResponse('packageId is required.', 400);

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return errorResponse('Database configuration unavailable.', 500);

  const pkgRes = await fetch(
    `${cfg.supabaseUrl}/rest/v1/trade_packages?id=eq.${encodeURIComponent(packageId)}&limit=1`,
    { headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` } },
  );
  if (!pkgRes.ok) return errorResponse('Unable to load trade package.', 500);
  const pkgRows = (await pkgRes.json().catch(() => [])) as TradePackageRow[];
  const pkg = pkgRows[0];
  if (!pkg) return errorResponse('Trade package not found.', 404);

  if (pkg.status !== 'approved' || !pkg.is_purchasable || !pkg.founder_approved_at) {
    return errorResponse(
      'This trade package is provisional and awaiting founder approval before purchases open.',
      403,
    );
  }

  if (!pkg.stripe_price_id) {
    return errorResponse('This trade package does not have a Stripe Price ID configured yet.', 503);
  }

  const { settings, endpoints } = await fetchPricingConfig();
  const varCost = sumReportVariableCostPence(endpoints, pkg.report_tier, settings.default_vat_rate_bps);
  const econ = calculateUnitEconomics({
    priceExVatPence: pkg.price_ex_vat_pence,
    credits: pkg.credits,
    variableCostPerReportPence: varCost,
    minMarginBps: settings.min_contribution_margin_bps,
  });

  if (!econ.meetsMarginFloor) {
    return errorResponse(
      `Checkout blocked: package margin (${econ.marginPct}%) is below the minimum required ${(settings.min_contribution_margin_bps / 100).toFixed(0)}% threshold.`,
      409,
    );
  }

  const stripeSecret =
    Deno.env.get('STRIPE_TRADE_SECRET_KEY')?.trim() ||
    Deno.env.get('STRIPE_SECRET_KEY')?.trim();
  if (!stripeSecret) {
    return errorResponse('Stripe secret key is not configured.', 503);
  }

  const isLiveKey = stripeSecret.startsWith('sk_live_') || stripeSecret.startsWith('rk_live_');
  const envLiveFlag = Deno.env.get('TRADE_LIVE_BILLING_ENABLED')?.trim() === 'true';
  if (isLiveKey && (!settings.live_billing_enabled || !envLiveFlag)) {
    return errorResponse(
      'Trade live billing is currently paused (sandbox testing mode only until founder approves live activation).',
      503,
    );
  }

  const origin = req.headers.get('origin') || 'https://carintelligence.co.uk';
  const mode = pkg.package_type === 'subscription' ? 'subscription' : 'payment';
  const form = new URLSearchParams();
  form.set('mode', mode);
  form.set('allow_promotion_codes', 'true');
  form.set('line_items[0][price]', pkg.stripe_price_id);
  form.set('line_items[0][quantity]', '1');
  form.set('success_url', `${origin}/trade/dashboard?checkout=success&package=${encodeURIComponent(pkg.id)}`);
  form.set('cancel_url', `${origin}/trade/dashboard?checkout=cancelled`);
  form.set('client_reference_id', dealer.organisation.id);
  form.set('metadata[context]', 'trade');
  form.set('metadata[organisation_id]', dealer.organisation.id);
  form.set('metadata[package_id]', pkg.id);
  form.set('metadata[package_type]', pkg.package_type);
  form.set('metadata[credits]', String(pkg.credits));
  form.set('metadata[expiry_days]', String(pkg.credit_expiry_days));
  form.set('metadata[price_ex_vat_pence]', String(pkg.price_ex_vat_pence));
  form.set('metadata[unit_estimated_cost_pence]', String(varCost));
  form.set('metadata[actor_user_id]', dealer.user.id);

  if (mode === 'payment') {
    form.set('invoice_creation[enabled]', 'true');
  } else {
    form.set('subscription_data[metadata][context]', 'trade');
    form.set('subscription_data[metadata][organisation_id]', dealer.organisation.id);
    form.set('subscription_data[metadata][package_id]', pkg.id);
    form.set('subscription_data[metadata][credits]', String(pkg.credits));
    form.set('subscription_data[metadata][expiry_days]', String(pkg.credit_expiry_days));
    form.set('subscription_data[metadata][price_ex_vat_pence]', String(pkg.price_ex_vat_pence));
    form.set('subscription_data[metadata][unit_estimated_cost_pence]', String(varCost));
  }

  if (dealer.organisation.stripe_customer_id) {
    form.set('customer', dealer.organisation.stripe_customer_id);
  } else {
    form.set('customer_email', dealer.organisation.business_email);
  }

  const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${stripeSecret}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });

  const payload = (await stripeRes.json().catch(() => null)) as {
    id?: string;
    url?: string;
    error?: { message?: string };
  } | null;

  if (!stripeRes.ok || !payload?.url) {
    return errorResponse(payload?.error?.message || `Stripe returned HTTP ${stripeRes.status}`, 502);
  }

  return jsonResponse({
    success: true,
    sessionId: payload.id,
    url: payload.url,
    sandboxMode: !isLiveKey,
  });
});
