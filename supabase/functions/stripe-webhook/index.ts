import { errorResponse, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig } from '../_shared/auth.ts';
import { CONSUMER_PLAN_SPECS, resolveAuthoritativeConsumerCredits } from '../_shared/pricing.ts';
import { verifyStripeSignature } from '../_shared/stripeSignature.ts';
import {
  calculateCreatorCommissionPence,
  DEFAULT_PARTNER_COST_ASSUMPTIONS,
  extractVatAndNetExVat,
  isRetailPartnerEligiblePackage,
  resolveEffectiveCommissionRule,
  type PartnerAgreementRecord,
  type PartnerCampaignRecord,
  type RetailPartnerPackageId,
} from '../_shared/partnerProgramme.ts';

export { verifyStripeSignature };

/**
 * Atomic, fail-closed Stripe Webhook handler:
 * - Verifies HMAC-SHA256 Stripe-Signature (with rotation support).
 * - Resolves consumer credits from authoritative server-side `CONSUMER_PLAN_SPECS`.
 * - Handles completed, delayed async succeeded/failed, subscription updated/deleted,
 *   failed invoices, refunds (`charge.refunded`), and chargebacks (`charge.dispute.created`).
 * - Enforces idempotency + out-of-order protection inside Postgres transactions.
 * - Returns HTTP 500 on any DB error so Stripe retries automatically.
 */
Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return errorResponse('Method not allowed.', 405);
  }

  const primarySecret = Deno.env.get('STRIPE_WEBHOOK_SECRET')?.trim() ?? '';
  const tradeSecret = Deno.env.get('STRIPE_TRADE_WEBHOOK_SECRET')?.trim() ?? '';
  if (!primarySecret && !tradeSecret) {
    return errorResponse('STRIPE_WEBHOOK_SECRET is not configured.', 500);
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) {
    return errorResponse('SUPABASE_SERVICE_ROLE_KEY is not configured.', 500);
  }

  const sigHeader = req.headers.get('stripe-signature') ?? '';
  const rawBody = await req.text();
  const validPrimary = primarySecret
    ? await verifyStripeSignature(rawBody, sigHeader, primarySecret)
    : false;
  const validTrade =
    !validPrimary && tradeSecret
      ? await verifyStripeSignature(rawBody, sigHeader, tradeSecret)
      : false;

  if (!validPrimary && !validTrade) {
    return errorResponse('Invalid Stripe webhook signature.', 400);
  }

  let event: {
    id: string;
    type: string;
    created?: number;
    data?: { object?: Record<string, unknown> };
  };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return errorResponse('Invalid JSON webhook payload.', 400);
  }

  if (!event?.id || !event?.type) {
    return errorResponse('Malformed Stripe event payload.', 400);
  }

  const obj = event.data?.object ?? {};
  const metadata = (obj.metadata as Record<string, unknown> | undefined) ?? {};
  const subDetails =
    (obj.subscription_details as { metadata?: Record<string, unknown> } | undefined)?.metadata ?? {};
  const tradeMeta =
    metadata.context === 'trade' ? metadata : subDetails.context === 'trade' ? subDetails : null;
  const eventCreatedIso =
    typeof event.created === 'number' && Number.isFinite(event.created)
      ? new Date(event.created * 1000).toISOString()
      : new Date().toISOString();

  const dbHeaders = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
  };

  // =========================================================================
  // B2B Trade Webhook Handler (strictly isolated from consumer Stripe flow)
  // =========================================================================
  if (tradeMeta) {
    const orgId = typeof tradeMeta.organisation_id === 'string' ? tradeMeta.organisation_id : null;
    const pkgId = typeof tradeMeta.package_id === 'string' ? tradeMeta.package_id : null;
    const tradeCustomerId = typeof obj.customer === 'string' ? obj.customer : null;
    const tradeSubId =
      typeof obj.subscription === 'string'
        ? obj.subscription
        : event.type.startsWith('customer.subscription.') && typeof obj.id === 'string'
          ? obj.id
          : null;

    if (
      (event.type === 'checkout.session.completed' ||
        event.type === 'checkout.session.async_payment_succeeded') &&
      orgId
    ) {
      const paymentStatus = typeof obj.payment_status === 'string' ? obj.payment_status : 'unpaid';
      if (
        event.type === 'checkout.session.completed' &&
        paymentStatus !== 'paid' &&
        paymentStatus !== 'no_payment_required'
      ) {
        return jsonResponse({ received: true, context: 'trade', skipped: 'awaiting_async_payment' });
      }
      const credits = Number.parseInt(String(tradeMeta.credits ?? '0'), 10) || 0;
      const expiryDays = Number.parseInt(String(tradeMeta.expiry_days ?? '180'), 10) || 180;
      const priceExVat = Number.parseInt(String(tradeMeta.price_ex_vat_pence ?? '0'), 10) || 0;
      const unitEstCost =
        Number.parseInt(String(tradeMeta.unit_estimated_cost_pence ?? '295'), 10) || 295;
      const isSub = obj.mode === 'subscription' || tradeMeta.package_type === 'subscription';

      if (credits > 0 && !isSub) {
        const grantRes = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/grant_dealer_credits`, {
          method: 'POST',
          headers: dbHeaders,
          body: JSON.stringify({
            p_organisation_id: orgId,
            p_source_type: 'payg_purchase',
            p_package_id: pkgId,
            p_billing_event_id: event.id,
            p_credits: credits,
            p_unit_revenue_ex_vat_pence: Math.round(priceExVat / Math.max(1, credits)),
            p_unit_estimated_cost_pence: unitEstCost,
            p_expiry_days: expiryDays,
            p_actor_user_id:
              typeof tradeMeta.actor_user_id === 'string' ? tradeMeta.actor_user_id : null,
            p_note: `Stripe PAYG purchase (${pkgId ?? 'bundle'})`,
          }),
        });
        if (!grantRes.ok) {
          return errorResponse('Failed to grant trade credits; retry requested.', 500);
        }

        const amountTotal =
          typeof obj.amount_total === 'number' ? Math.round(obj.amount_total) : priceExVat;
        const invRes = await fetch(
          `${cfg.supabaseUrl}/rest/v1/dealer_invoices?on_conflict=billing_event_id`,
          {
            method: 'POST',
            headers: { ...dbHeaders, Prefer: 'resolution=ignore-duplicates,return=minimal' },
            body: JSON.stringify({
              organisation_id: orgId,
              billing_event_id: event.id,
              stripe_invoice_id: typeof obj.invoice === 'string' ? obj.invoice : null,
              stripe_payment_intent_id:
                typeof obj.payment_intent === 'string' ? obj.payment_intent : null,
              package_id: pkgId,
              description: `${pkgId ?? 'Trade bundle'} (${credits} reports)`,
              amount_ex_vat_pence: priceExVat || amountTotal,
              vat_pence: Math.max(0, amountTotal - (priceExVat || amountTotal)),
              amount_total_pence: amountTotal,
              currency: typeof obj.currency === 'string' ? obj.currency.toLowerCase() : 'gbp',
              credits_granted: credits,
              status: 'paid',
            }),
          },
        );
        if (!invRes.ok) {
          return errorResponse('Failed to record trade invoice; retry requested.', 500);
        }
      }

      const patchRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/dealer_organisations?id=eq.${encodeURIComponent(orgId)}`,
        {
          method: 'PATCH',
          headers: { ...dbHeaders, Prefer: 'return=minimal' },
          body: JSON.stringify({
            ...(tradeCustomerId ? { stripe_customer_id: tradeCustomerId } : {}),
            ...(tradeSubId
              ? { stripe_subscription_id: tradeSubId, stripe_subscription_status: 'active' }
              : {}),
            ...(pkgId && isSub ? { active_package_id: pkgId } : {}),
            updated_at: new Date().toISOString(),
          }),
        },
      );
      if (!patchRes.ok) {
        return errorResponse('Failed to update dealer subscription status; retry requested.', 500);
      }

      return jsonResponse({ received: true, context: 'trade', eventType: event.type });
    }

    if (event.type === 'invoice.paid' && orgId) {
      const credits = Number.parseInt(String(tradeMeta.credits ?? '0'), 10) || 0;
      const expiryDays = Number.parseInt(String(tradeMeta.expiry_days ?? '30'), 10) || 30;
      const priceExVat = Number.parseInt(String(tradeMeta.price_ex_vat_pence ?? '0'), 10) || 0;
      const unitEstCost =
        Number.parseInt(String(tradeMeta.unit_estimated_cost_pence ?? '295'), 10) || 295;
      const amountPaid =
        typeof obj.amount_paid === 'number' ? Math.round(obj.amount_paid) : priceExVat;
      const subtotal =
        typeof obj.subtotal_excluding_tax === 'number'
          ? Math.round(obj.subtotal_excluding_tax)
          : priceExVat || amountPaid;
      const tax = typeof obj.tax === 'number' ? Math.round(obj.tax) : Math.max(0, amountPaid - subtotal);

      if (credits > 0 && obj.billing_reason !== 'manual') {
        const grantRes = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/grant_dealer_credits`, {
          method: 'POST',
          headers: dbHeaders,
          body: JSON.stringify({
            p_organisation_id: orgId,
            p_source_type: 'subscription_renewal',
            p_package_id: pkgId,
            p_billing_event_id: event.id,
            p_credits: credits,
            p_unit_revenue_ex_vat_pence: Math.round(subtotal / Math.max(1, credits)),
            p_unit_estimated_cost_pence: unitEstCost,
            p_expiry_days: expiryDays,
            p_note: `Stripe subscription renewal (${pkgId ?? 'monthly'})`,
          }),
        });
        if (!grantRes.ok) {
          return errorResponse('Failed to grant trade subscription credits; retry requested.', 500);
        }
      }

      const invRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/dealer_invoices?on_conflict=billing_event_id`,
        {
          method: 'POST',
          headers: { ...dbHeaders, Prefer: 'resolution=ignore-duplicates,return=minimal' },
          body: JSON.stringify({
            organisation_id: orgId,
            billing_event_id: event.id,
            stripe_invoice_id: typeof obj.id === 'string' ? obj.id : null,
            stripe_payment_intent_id:
              typeof obj.payment_intent === 'string' ? obj.payment_intent : null,
            hosted_invoice_url:
              typeof obj.hosted_invoice_url === 'string' ? obj.hosted_invoice_url : null,
            invoice_pdf_url: typeof obj.invoice_pdf === 'string' ? obj.invoice_pdf : null,
            package_id: pkgId,
            description: `Trade subscription invoice (${pkgId ?? 'monthly'})`,
            amount_ex_vat_pence: subtotal,
            vat_pence: tax,
            amount_total_pence: amountPaid,
            currency: typeof obj.currency === 'string' ? obj.currency.toLowerCase() : 'gbp',
            credits_granted: credits,
            status: 'paid',
          }),
        },
      );
      if (!invRes.ok) {
        return errorResponse('Failed to persist trade renewal invoice; retry requested.', 500);
      }

      return jsonResponse({ received: true, context: 'trade', eventType: 'invoice.paid' });
    }

    if (
      (event.type === 'customer.subscription.updated' ||
        event.type === 'customer.subscription.deleted' ||
        event.type === 'invoice.payment_failed') &&
      orgId
    ) {
      const subStatus =
        event.type === 'customer.subscription.deleted'
          ? 'canceled'
          : event.type === 'invoice.payment_failed'
            ? 'past_due'
            : String(obj.status ?? 'inactive');
      const periodEnd =
        typeof obj.current_period_end === 'number' && Number.isFinite(obj.current_period_end)
          ? new Date(obj.current_period_end * 1000).toISOString()
          : null;
      const patchRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/dealer_organisations?id=eq.${encodeURIComponent(orgId)}`,
        {
          method: 'PATCH',
          headers: { ...dbHeaders, Prefer: 'return=minimal' },
          body: JSON.stringify({
            stripe_subscription_status: subStatus,
            ...(periodEnd ? { current_period_end: periodEnd } : {}),
            updated_at: new Date().toISOString(),
          }),
        },
      );
      if (!patchRes.ok) {
        return errorResponse('Failed to update trade subscription status; retry requested.', 500);
      }
      return jsonResponse({ received: true, context: 'trade', subStatus });
    }

    return jsonResponse({ received: true, context: 'trade', ignored: event.type });
  }

  // =========================================================================
  // Consumer Refund & Chargeback Reconciliation (Atomic)
  // =========================================================================
  if (event.type === 'charge.refunded' || event.type === 'charge.dispute.created') {
    const paymentIntentId =
      typeof obj.payment_intent === 'string' ? obj.payment_intent : null;
    const chargeId =
      event.type === 'charge.dispute.created'
        ? typeof obj.charge === 'string'
          ? obj.charge
          : null
        : typeof obj.id === 'string'
          ? obj.id
          : null;
    const isFullReversal =
      event.type === 'charge.dispute.created'
        ? true
        : Boolean(obj.refunded) ||
          (typeof obj.amount_refunded === 'number' &&
            typeof obj.amount === 'number' &&
            obj.amount > 0 &&
            obj.amount_refunded >= obj.amount);

    const revRes = await fetch(
      `${cfg.supabaseUrl}/rest/v1/rpc/process_stripe_refund_or_dispute`,
      {
        method: 'POST',
        headers: dbHeaders,
        body: JSON.stringify({
          p_event_id: event.id,
          p_event_type: event.type,
          p_payment_intent_id: paymentIntentId,
          p_charge_id: chargeId,
          p_is_full_reversal: isFullReversal,
          p_payload: event,
        }),
      },
    );

    if (!revRes.ok) {
      return errorResponse('Failed to reconcile refund/dispute; retry requested.', 500);
    }

    // Also adjust new Retail Partner Programme commission ledger (full reversal, partial refund, or chargeback)
    const amountRefundedPence =
      typeof obj.amount_refunded === 'number' && Number.isFinite(obj.amount_refunded)
        ? Math.round(obj.amount_refunded)
        : null;
    await fetch(
      `${cfg.supabaseUrl}/rest/v1/rpc/adjust_partner_commission_for_refund_or_dispute`,
      {
        method: 'POST',
        headers: dbHeaders,
        body: JSON.stringify({
          p_payment_intent_id: paymentIntentId,
          p_charge_id: chargeId,
          p_event_type: event.type,
          p_amount_refunded_pence: amountRefundedPence,
          p_is_full_reversal: isFullReversal,
        }),
      },
    ).catch(() => {});

    // Also mark any matching trade invoice as refunded/disputed if applicable
    if (paymentIntentId) {
      await fetch(
        `${cfg.supabaseUrl}/rest/v1/dealer_invoices?stripe_payment_intent_id=eq.${encodeURIComponent(paymentIntentId)}`,
        {
          method: 'PATCH',
          headers: { ...dbHeaders, Prefer: 'return=minimal' },
          body: JSON.stringify({
            status: event.type === 'charge.dispute.created' ? 'disputed' : 'refunded',
          }),
        },
      ).catch(() => {});
    }

    const revJson = (await revRes.json().catch(() => ({ ok: true }))) as Record<string, unknown>;
    return jsonResponse({ received: true, reversalHandled: true, ...revJson });
  }

  // =========================================================================
  // Consumer Purchase & Subscription Lifecycle Events
  // =========================================================================
  const userId =
    (typeof metadata.user_id === 'string' && metadata.user_id) ||
    (typeof obj.client_reference_id === 'string' && obj.client_reference_id) ||
    null;

  const customerId = typeof obj.customer === 'string' ? obj.customer : null;
  const subscriptionId =
    typeof obj.subscription === 'string'
      ? obj.subscription
      : event.type.startsWith('customer.subscription.') && typeof obj.id === 'string'
        ? obj.id
        : null;

  const metaPlan =
    metadata.plan_tier === 'trade_pro' || metadata.plan_tier === 'buyer_pass'
      ? metadata.plan_tier
      : null;

  const paymentIntentId = typeof obj.payment_intent === 'string' ? obj.payment_intent : null;
  const chargeId = typeof obj.latest_charge === 'string' ? obj.latest_charge : null;
  const amountPence =
    typeof obj.amount_total === 'number' && Number.isFinite(obj.amount_total)
      ? Math.max(0, Math.round(obj.amount_total))
      : null;

  let planTier: string | null = null;
  let creditsDelta = 0;
  let planExpiresAt: string | null = null;

  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded'
  ) {
    const paymentStatus = typeof obj.payment_status === 'string' ? obj.payment_status : 'unpaid';
    if (
      event.type === 'checkout.session.completed' &&
      paymentStatus !== 'paid' &&
      paymentStatus !== 'no_payment_required'
    ) {
      return jsonResponse({ received: true, skipped: 'awaiting_async_payment' });
    }
    planTier = metaPlan ?? (obj.mode === 'subscription' ? 'trade_pro' : 'buyer_pass');
    // Server-side authoritative credit resolution from bundle_id (never blindly trust numeric metadata)
    creditsDelta = resolveAuthoritativeConsumerCredits(metadata.bundle_id, planTier);
  } else if (event.type === 'checkout.session.async_payment_failed') {
    // Record audit event without granting any credits or plan upgrade
    planTier = null;
    creditsDelta = 0;
  } else if (event.type === 'customer.subscription.deleted') {
    planTier = 'free';
    planExpiresAt = new Date().toISOString();
  } else if (event.type === 'customer.subscription.updated') {
    const status = typeof obj.status === 'string' ? obj.status : '';
    const active = status === 'active' || status === 'trialing';
    planTier = active ? metaPlan ?? 'trade_pro' : 'free';
    if (typeof obj.current_period_end === 'number' && Number.isFinite(obj.current_period_end)) {
      planExpiresAt = new Date(obj.current_period_end * 1000).toISOString();
    }
  } else if (event.type === 'invoice.payment_failed') {
    // Record failed renewal without mutating active grace period prematurely (Stripe emits subscription.updated when unpaid/canceled)
    planTier = null;
    creditsDelta = 0;
  } else {
    return jsonResponse({ received: true, ignored: event.type });
  }

  const rpcRes = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/process_stripe_billing_event`, {
    method: 'POST',
    headers: dbHeaders,
    body: JSON.stringify({
      p_event_id: event.id,
      p_user_id: userId,
      p_stripe_customer_id: customerId,
      p_stripe_subscription_id: subscriptionId,
      p_event_type: event.type,
      p_plan_tier: planTier,
      p_credits_delta: creditsDelta,
      p_plan_expires_at: planExpiresAt,
      p_payload: event,
      p_stripe_payment_intent_id: paymentIntentId,
      p_stripe_charge_id: chargeId,
      p_amount_pence: amountPence,
      p_event_created_at: eventCreatedIso,
    }),
  });

  if (!rpcRes.ok) {
    console.error('[stripe-webhook] Atomic RPC failed with HTTP', rpcRes.status);
    return errorResponse('Failed to persist billing entitlement; retry requested.', 500);
  }

  const rpcResult = (await rpcRes.json().catch(() => ({ ok: true }))) as Record<string, unknown>;

  // =========================================================================
  // Retail-Only Partner Programme Authoritative Commission Ledger Allocation
  // (Strictly excludes trade_pro, B2B trade, and DealShield transactions!)
  // =========================================================================
  const partnerCreatorId =
    typeof metadata.partner_creator_id === 'string' ? metadata.partner_creator_id.trim() : '';
  const partnerAgreementId =
    typeof metadata.partner_agreement_id === 'string' ? metadata.partner_agreement_id.trim() : '';
  const partnerCampaignId =
    typeof metadata.partner_campaign_id === 'string' ? metadata.partner_campaign_id.trim() : null;
  const bundleIdForPartner =
    typeof metadata.bundle_id === 'string' ? metadata.bundle_id.trim() : '';

  if (
    (event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded') &&
    !rpcResult.duplicate &&
    partnerCreatorId &&
    partnerAgreementId &&
    isRetailPartnerEligiblePackage(bundleIdForPartner, String(metadata.context ?? 'retail'))
  ) {
    try {
      const [agRes, campRes, settingsRes] = await Promise.all([
        fetch(
          `${cfg.supabaseUrl}/rest/v1/partner_agreements?id=eq.${encodeURIComponent(partnerAgreementId)}&creator_id=eq.${encodeURIComponent(partnerCreatorId)}&limit=1`,
          { headers: dbHeaders },
        ),
        partnerCampaignId
          ? fetch(
              `${cfg.supabaseUrl}/rest/v1/partner_campaigns?id=eq.${encodeURIComponent(partnerCampaignId)}&limit=1`,
              { headers: dbHeaders },
            )
          : Promise.resolve(null),
        fetch(`${cfg.supabaseUrl}/rest/v1/partner_programme_settings?id=eq.1&limit=1`, {
          headers: dbHeaders,
        }),
      ]);

      const agRows = agRes.ok ? ((await agRes.json().catch(() => [])) as PartnerAgreementRecord[]) : [];
      const agreement = agRows[0];
      const campRows = campRes?.ok
        ? ((await campRes.json().catch(() => [])) as PartnerCampaignRecord[])
        : [];
      const campaign = campRows[0] ?? null;
      const setRows = settingsRes.ok
        ? ((await settingsRes.json().catch(() => [])) as Array<Record<string, number>>)
        : [];
      const s = setRows[0];

      if (agreement && agreement.accepted_at) {
        const retailPkgId = bundleIdForPartner as RetailPartnerPackageId;
        const spec = CONSUMER_PLAN_SPECS[retailPkgId];
        const grossPence = spec.pricePence;
        const netPaidPence = amountPence ?? grossPence;
        const discountPence = Math.max(0, grossPence - netPaidPence);
        const vatRateBps = agreement.vat_rate_bps ?? DEFAULT_PARTNER_COST_ASSUMPTIONS.vatRateBps;
        const { vatPence, netExVatPence } = extractVatAndNetExVat(netPaidPence, vatRateBps);

        const commRule = resolveEffectiveCommissionRule({
          packageId: retailPkgId,
          agreement,
          campaign,
        });
        const creditsSold = Math.max(1, creditsDelta || spec.credits);
        const commissionPence = calculateCreatorCommissionPence({
          commissionType: commRule.commissionType,
          commissionValue: commRule.commissionValue,
          reportCreditsSold: creditsSold,
          netExVatPence,
        });

        const supplierCostPence =
          (s?.est_supplier_cost_per_credit_pence ??
            DEFAULT_PARTNER_COST_ASSUMPTIONS.supplierCostPerCreditPence) * creditsSold;
        const aiCostPence =
          (s?.est_ai_cost_per_credit_pence ??
            DEFAULT_PARTNER_COST_ASSUMPTIONS.aiCostPerCreditPence) * creditsSold;
        const paymentFeePence =
          netPaidPence > 0
            ? Math.round(
                (netPaidPence *
                  (s?.est_payment_fee_bps ?? DEFAULT_PARTNER_COST_ASSUMPTIONS.paymentFeeBps)) /
                  10_000,
              ) +
              (s?.est_payment_fee_fixed_pence ??
                DEFAULT_PARTNER_COST_ASSUMPTIONS.paymentFeeFixedPence)
            : 0;

        const holdingDays = agreement.holding_period_days ?? 14;
        const payableAfter = new Date(Date.now() + holdingDays * 86_400_000).toISOString();
        const resolvedBuyerId = typeof rpcResult.userId === 'string' ? rpcResult.userId : userId;

        await fetch(
          `${cfg.supabaseUrl}/rest/v1/partner_commission_ledger?on_conflict=billing_event_id`,
          {
            method: 'POST',
            headers: {
              ...dbHeaders,
              Prefer: 'resolution=ignore-duplicates,return=minimal',
            },
            body: JSON.stringify({
              billing_event_id: event.id,
              creator_id: partnerCreatorId,
              campaign_id: partnerCampaignId,
              agreement_id: agreement.id,
              agreement_version: agreement.version,
              buyer_user_id: resolvedBuyerId,
              stripe_payment_intent_id: paymentIntentId,
              stripe_charge_id: chargeId,
              stripe_checkout_session_id: typeof obj.id === 'string' ? obj.id : null,
              package_id: retailPkgId,
              report_credits_sold: creditsSold,
              attribution_source:
                metadata.attribution_source === 'promo_code' ||
                metadata.attribution_source === 'account_attribution'
                  ? metadata.attribution_source
                  : 'referral_link',
              promo_code_used:
                typeof metadata.promo_code_used === 'string' ? metadata.promo_code_used : null,
              gross_amount_pence: grossPence,
              discount_pence: discountPence,
              net_paid_pence: netPaidPence,
              vat_pence: vatPence,
              net_ex_vat_pence: netExVatPence,
              commission_type: commRule.commissionType,
              commission_rate_value: commRule.commissionValue,
              commission_pence: commissionPence,
              original_commission_pence: commissionPence,
              supplier_cost_pence: supplierCostPence,
              ai_cost_pence: aiCostPence,
              payment_fee_pence: paymentFeePence,
              cost_basis: 'estimated',
              currency: typeof obj.currency === 'string' ? obj.currency.toLowerCase() : 'gbp',
              status: 'pending',
              payable_after: payableAfter,
              calculation_snapshot: {
                agreementVersion: agreement.version,
                vatRateBps,
                commissionType: commRule.commissionType,
                commissionValue: commRule.commissionValue,
                creditsSold,
                netExVatPence,
                commissionPence,
              },
            }),
          },
        );

        // Increment campaign redemption count & log purchase_completed funnel event
        if (campaign) {
          await fetch(
            `${cfg.supabaseUrl}/rest/v1/partner_campaigns?id=eq.${encodeURIComponent(campaign.id)}`,
            {
              method: 'PATCH',
              headers: { ...dbHeaders, Prefer: 'return=minimal' },
              body: JSON.stringify({
                redemptions_count: (campaign.redemptions_count ?? 0) + 1,
                updated_at: new Date().toISOString(),
              }),
            },
          ).catch(() => {});

          await fetch(`${cfg.supabaseUrl}/rest/v1/partner_funnel_events`, {
            method: 'POST',
            headers: { ...dbHeaders, Prefer: 'return=minimal' },
            body: JSON.stringify({
              creator_id: partnerCreatorId,
              campaign_id: campaign.id,
              referral_code: campaign.referral_code,
              user_id: resolvedBuyerId,
              event_type: 'purchase_completed',
              package_id: retailPkgId,
            }),
          }).catch(() => {});
        }
      }
    } catch {
      // Never fail customer credit fulfillment if partner ledger write hits a transient error
    }
  }

  // Record legacy affiliate conversion (idempotent via unique billing_event_id; retail-only)
  const rawAffiliateCode =
    typeof metadata.affiliate_code === 'string' ? metadata.affiliate_code.trim().toUpperCase() : '';
  if (
    (event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded') &&
    !rpcResult.duplicate &&
    /^[A-Z0-9_-]{2,32}$/.test(rawAffiliateCode) &&
    planTier
  ) {
    try {
      const affRes = await fetch(
        `${cfg.supabaseUrl}/rest/v1/affiliates?select=code,commission_rate_bps&code=eq.${encodeURIComponent(
          rawAffiliateCode,
        )}&status=eq.active&limit=1`,
        {
          headers: {
            apikey: cfg.serviceKey,
            Authorization: `Bearer ${cfg.serviceKey}`,
          },
        },
      );
      if (affRes.ok) {
        const affRows = (await affRes.json().catch(() => [])) as Array<{
          code: string;
          commission_rate_bps: number;
        }>;
        const affiliate = affRows[0];
        if (affiliate) {
          const verifiedAmount = amountPence ?? 0;
          const commissionPence = Math.round(
            (verifiedAmount * affiliate.commission_rate_bps) / 10_000,
          );
          const currency = typeof obj.currency === 'string' ? obj.currency.toLowerCase() : 'gbp';
          const bundleId = typeof metadata.bundle_id === 'string' ? metadata.bundle_id : planTier;

          await fetch(
            `${cfg.supabaseUrl}/rest/v1/affiliate_conversions?on_conflict=billing_event_id`,
            {
              method: 'POST',
              headers: {
                ...dbHeaders,
                Prefer: 'resolution=ignore-duplicates,return=minimal',
              },
              body: JSON.stringify({
                billing_event_id: event.id,
                affiliate_code: affiliate.code,
                user_id: typeof rpcResult.userId === 'string' ? rpcResult.userId : userId,
                stripe_payment_intent_id: paymentIntentId,
                stripe_charge_id: chargeId,
                plan_tier: planTier,
                bundle_id: bundleId,
                amount_pence: verifiedAmount,
                commission_pence: commissionPence,
                currency,
                status: 'pending',
              }),
            },
          );
        }
      }
    } catch {
      // Never fail a paid customer's webhook if affiliate tracking encounters a transient error
    }
  }

  return jsonResponse({ received: true, ...rpcResult });
});
