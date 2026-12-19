import { errorResponse, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';
import { getSupabaseServerConfig, requireAuthenticatedUser } from '../_shared/auth.ts';
import {
  appendDealerAuditLog,
  fetchAuthUserEmailConfirmed,
  getActiveDealerMembership,
} from '../_shared/trade.ts';

interface TradeAccountBody {
  action?:
    | 'overview'
    | 'confirm_email'
    | 'submit_additional_info'
    | 'invite_member'
    | 'revoke_member'
    | 'billing_portal';
  notes?: string;
  stockListingUrl?: string;
  websiteUrl?: string;
  email?: string;
  role?: 'manager' | 'buyer' | 'viewer';
  membershipId?: string;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return errorResponse('Method not allowed. Use POST.', 405);
  }

  const auth = await requireAuthenticatedUser(req);
  if (!auth.ok) return errorResponse(auth.message, auth.status);

  const cfg = getSupabaseServerConfig();
  if (!cfg?.serviceKey) return errorResponse('Database configuration unavailable.', 500);

  let body: TradeAccountBody = {};
  try {
    body = (await req.json()) as TradeAccountBody;
  } catch {
    body = {};
  }

  const action = body.action ?? 'overview';
  const headers = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
  };

  // Auto-claim any pending employee invite matching this authenticated user's verified email
  if (auth.user.email) {
    await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_memberships?invited_email=ilike.${encodeURIComponent(
        auth.user.email,
      )}&user_id=is.null&status=eq.invited`,
      {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify({
          user_id: auth.user.id,
          status: 'active',
          updated_at: new Date().toISOString(),
        }),
      },
    ).catch(() => {});
  }

  const ctx = await getActiveDealerMembership(auth.user.id);
  if (!ctx) {
    return jsonResponse({ success: true, hasOrganisation: false });
  }

  const { organisation, role } = ctx;
  const orgId = organisation.id;

  // Auto-promote newly verified dealer email on first dashboard visit after clicking email link
  if (
    organisation.verification_status === 'unverified' &&
    Boolean(auth.user.email) &&
    auth.user.email!.toLowerCase() === organisation.business_email.toLowerCase()
  ) {
    const confirmedNow = await fetchAuthUserEmailConfirmed(req);
    if (confirmedNow) {
      await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_organisations?id=eq.${encodeURIComponent(orgId)}`, {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify({
          applicant_email_verified: true,
          verification_status: 'pending_review',
          updated_at: new Date().toISOString(),
        }),
      }).catch(() => {});
      organisation.applicant_email_verified = true;
      organisation.verification_status = 'pending_review';
      await appendDealerAuditLog({
        organisationId: orgId,
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        action: 'email_verified',
        previousStatus: 'unverified',
        newStatus: 'pending_review',
        reason: 'Applicant verified matching business email via sign-up confirmation link.',
      });
    }
  }

  if (action === 'confirm_email') {
    const confirmed = await fetchAuthUserEmailConfirmed(req);
    const matches =
      Boolean(auth.user.email) &&
      auth.user.email!.toLowerCase() === organisation.business_email.toLowerCase();
    if (confirmed && matches && organisation.verification_status === 'unverified') {
      await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_organisations?id=eq.${encodeURIComponent(orgId)}`, {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify({
          applicant_email_verified: true,
          verification_status: 'pending_review',
          updated_at: new Date().toISOString(),
        }),
      });
      await appendDealerAuditLog({
        organisationId: orgId,
        actorUserId: auth.user.id,
        actorEmail: auth.user.email,
        action: 'email_verified',
        previousStatus: 'unverified',
        newStatus: 'pending_review',
        reason: 'Applicant verified matching business email.',
      });
      return jsonResponse({ success: true, verified: true, verificationStatus: 'pending_review' });
    }
    return jsonResponse({
      success: true,
      verified: confirmed && matches,
      verificationStatus: organisation.verification_status,
    });
  }

  if (action === 'submit_additional_info') {
    if (role !== 'owner' && role !== 'manager') {
      return errorResponse('Only an owner or manager can update the application.', 403);
    }
    if (
      organisation.verification_status !== 'further_info_required' &&
      organisation.verification_status !== 'unverified'
    ) {
      return errorResponse('Application is not awaiting additional information.', 400);
    }
    const patch: Record<string, unknown> = {
      verification_status: 'pending_review',
      updated_at: new Date().toISOString(),
    };
    if (typeof body.notes === 'string' && body.notes.trim()) {
      patch.supporting_evidence_notes = [
        organisation.supporting_evidence_notes,
        `[Resubmitted ${new Date().toISOString().slice(0, 10)}] ${body.notes.trim().slice(0, 1500)}`,
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    if (typeof body.stockListingUrl === 'string' && body.stockListingUrl.trim()) {
      patch.stock_listing_url = body.stockListingUrl.trim().slice(0, 400);
    }
    if (typeof body.websiteUrl === 'string' && body.websiteUrl.trim()) {
      patch.website_url = body.websiteUrl.trim().slice(0, 300);
    }
    await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_organisations?id=eq.${encodeURIComponent(orgId)}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify(patch),
    });
    await appendDealerAuditLog({
      organisationId: orgId,
      actorUserId: auth.user.id,
      actorEmail: auth.user.email,
      action: 'additional_info_submitted',
      previousStatus: organisation.verification_status,
      newStatus: 'pending_review',
      reason: 'Dealer submitted requested verification details.',
    });
    return jsonResponse({ success: true, verificationStatus: 'pending_review' });
  }

  if (action === 'invite_member') {
    if (role !== 'owner' && role !== 'manager') {
      return errorResponse('Only owners or managers can invite team members.', 403);
    }
    if (organisation.verification_status !== 'approved') {
      return errorResponse('Your dealership must be approved before adding team members.', 403);
    }
    const inviteEmail = (body.email ?? '').trim().toLowerCase();
    const inviteRole = body.role ?? 'buyer';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inviteEmail)) {
      return errorResponse('Enter a valid employee email address.', 400);
    }
    if (!['manager', 'buyer', 'viewer'].includes(inviteRole)) {
      return errorResponse('Role must be manager, buyer, or viewer.', 400);
    }

    await fetch(`${cfg.supabaseUrl}/rest/v1/dealer_memberships`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        organisation_id: orgId,
        invited_email: inviteEmail,
        role: inviteRole,
        status: 'invited',
      }),
    });
    await appendDealerAuditLog({
      organisationId: orgId,
      actorUserId: auth.user.id,
      actorEmail: auth.user.email,
      action: 'member_invited',
      metadata: { invitedEmail: inviteEmail, role: inviteRole },
    });
    return jsonResponse({ success: true, message: `Invite saved for ${inviteEmail}. They will join automatically once they sign in to Car AI with that email.` });
  }

  if (action === 'revoke_member') {
    if (role !== 'owner' && role !== 'manager') {
      return errorResponse('Only owners or managers can revoke team access.', 403);
    }
    const memId = (body.membershipId ?? '').trim();
    if (!memId) return errorResponse('membershipId is required.', 400);
    await fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_memberships?id=eq.${encodeURIComponent(memId)}&organisation_id=eq.${encodeURIComponent(orgId)}&role=neq.owner`,
      {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'revoked', updated_at: new Date().toISOString() }),
      },
    );
    return jsonResponse({ success: true });
  }

  if (action === 'billing_portal') {
    if (role !== 'owner' && role !== 'manager') {
      return errorResponse('Only owners or managers can open the billing portal.', 403);
    }
    const stripeKey =
      Deno.env.get('STRIPE_TRADE_SECRET_KEY')?.trim() ||
      Deno.env.get('STRIPE_SECRET_KEY')?.trim();
    if (!stripeKey || !organisation.stripe_customer_id) {
      return errorResponse('No active Stripe billing account found for this dealership yet.', 400);
    }
    const origin = req.headers.get('origin') || 'https://carintelligence.co.uk';
    const form = new URLSearchParams();
    form.set('customer', organisation.stripe_customer_id);
    form.set('return_url', `${origin}/trade/dashboard`);
    const pRes = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    const pJson = (await pRes.json().catch(() => null)) as { url?: string; error?: { message?: string } } | null;
    if (!pRes.ok || !pJson?.url) {
      return errorResponse(pJson?.error?.message || 'Unable to open Stripe billing portal.', 502);
    }
    return jsonResponse({ success: true, url: pJson.url });
  }

  // Default: overview
  const [batchesRes, ledgerRes, reportsRes, membersRes, invoicesRes] = await Promise.all([
    fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_credit_batches?organisation_id=eq.${encodeURIComponent(orgId)}&order=expires_at.asc&limit=50`,
      { headers },
    ),
    fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_credit_ledger?organisation_id=eq.${encodeURIComponent(orgId)}&order=created_at.desc&limit=50`,
      { headers },
    ),
    fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_reports?select=id,vrm,normalised_vrm,make,model,year_of_manufacture,status,revenue_ex_vat_pence,estimated_cost_pence,provider_errors,created_at,completed_at&organisation_id=eq.${encodeURIComponent(orgId)}&order=created_at.desc&limit=100`,
      { headers },
    ),
    fetch(
      `${cfg.supabaseUrl}/rest/v1/dealer_memberships?select=id,user_id,invited_email,role,status,created_at&organisation_id=eq.${encodeURIComponent(orgId)}&order=created_at.asc`,
      { headers },
    ),
    role === 'owner' || role === 'manager'
      ? fetch(
          `${cfg.supabaseUrl}/rest/v1/dealer_invoices?organisation_id=eq.${encodeURIComponent(orgId)}&order=created_at.desc&limit=50`,
          { headers },
        )
      : Promise.resolve(null),
  ]);

  const batches = batchesRes.ok ? ((await batchesRes.json().catch(() => [])) as Array<{ credits_remaining: number; expires_at: string }>) : [];
  const now = Date.now();
  const activeBatches = batches.filter((b) => b.credits_remaining > 0 && Date.parse(b.expires_at) > now);
  const availableCredits = activeBatches.reduce((sum, b) => sum + b.credits_remaining, 0);
  const earliestExpiry = activeBatches[0]?.expires_at ?? null;

  return jsonResponse({
    success: true,
    hasOrganisation: true,
    role,
    organisation,
    availableCredits,
    earliestExpiry,
    batches,
    ledger: ledgerRes.ok ? await ledgerRes.json().catch(() => []) : [],
    reports: reportsRes.ok ? await reportsRes.json().catch(() => []) : [],
    members: membersRes.ok ? await membersRes.json().catch(() => []) : [],
    invoices: invoicesRes && invoicesRes.ok ? await invoicesRes.json().catch(() => []) : [],
  });
});
