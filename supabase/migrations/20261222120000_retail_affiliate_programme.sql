-- ============================================================================
-- Car AI — Retail Affiliate Programme, Creator Portal, Marketing Analytics
-- & Removal of Arbitrary £250 Daily Retail Fulfilment Cap
-- Additive, non-destructive, idempotent. Strictly retail-only (excludes all
-- B2B trade subscriptions, dealership accounts, trade reports, & DealShield).
-- ============================================================================

-- ============================================================================
-- 1. Remove arbitrary £250 daily ceiling on legitimate customer-funded reports
--    Keep emergency pause switch + configurable alert threshold + entitlement controls
-- ============================================================================
alter table public.operational_spend_controls
  add column if not exists enforce_hard_daily_cap boolean not null default false,
  add column if not exists daily_alert_threshold_pence integer not null default 25000 check (daily_alert_threshold_pence >= 0);

update public.operational_spend_controls
  set enforce_hard_daily_cap = false,
      daily_alert_threshold_pence = coalesce(daily_alert_threshold_pence, 25000),
      updated_at = now()
  where id = 1;

create or replace function public.check_operational_spend_cap(
  p_additional_pence numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ctrl public.operational_spend_controls%rowtype;
  v_today_spend numeric := 0;
  v_projected numeric := 0;
  v_alert_pence integer := 25000;
begin
  select * into v_ctrl
  from public.operational_spend_controls
  where id = 1;

  if not found then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'Operational spend controls are not initialised.'
    );
  end if;

  if v_ctrl.paid_lookups_paused then
    return jsonb_build_object(
      'allowed', false,
      'paused', true,
      'reason', coalesce(v_ctrl.pause_reason, 'Paid vehicle intelligence lookups are temporarily paused for maintenance.')
    );
  end if;

  select coalesce(sum(est_cost_pence), 0) into v_today_spend
  from public.api_usage_logs
  where created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc';

  v_projected := v_today_spend + greatest(0, coalesce(p_additional_pence, 0));
  v_alert_pence := greatest(0, coalesce(v_ctrl.daily_alert_threshold_pence, v_ctrl.daily_supplier_spend_cap_pence, 25000));

  -- Never impose an arbitrary global sales ceiling on legitimate paid retail fulfilment
  -- unless an administrator explicitly enables enforce_hard_daily_cap = true.
  if v_ctrl.enforce_hard_daily_cap = true
     and v_ctrl.daily_supplier_spend_cap_pence > 0
     and v_projected > v_ctrl.daily_supplier_spend_cap_pence then
    return jsonb_build_object(
      'allowed', false,
      'capExceeded', true,
      'todaySpendPence', v_today_spend,
      'dailyCapPence', v_ctrl.daily_supplier_spend_cap_pence,
      'reason', 'Configured emergency daily supplier spend cap reached.'
    );
  end if;

  return jsonb_build_object(
    'allowed', true,
    'todaySpendPence', v_today_spend,
    'alertThresholdPence', v_alert_pence,
    'alertTriggered', (v_alert_pence > 0 and v_projected >= v_alert_pence)
  );
end;
$$;

revoke all on function public.check_operational_spend_cap(numeric) from public, anon, authenticated;
grant execute on function public.check_operational_spend_cap(numeric) to service_role;

-- ============================================================================
-- 2. Programme Settings (configurable margin floor, VAT, holding & payout defaults)
-- ============================================================================
create table if not exists public.partner_programme_settings (
  id integer primary key default 1 check (id = 1),
  min_contribution_margin_bps integer not null default 3500 check (min_contribution_margin_bps between 0 and 9500),
  default_vat_rate_bps integer not null default 2000 check (default_vat_rate_bps between 0 and 3000),
  default_holding_period_days integer not null default 14 check (default_holding_period_days between 0 and 180),
  default_minimum_payout_pence integer not null default 2500 check (default_minimum_payout_pence >= 0),
  default_attribution_window_days integer not null default 30 check (default_attribution_window_days between 1 and 365),
  est_supplier_cost_per_credit_pence integer not null default 215 check (est_supplier_cost_per_credit_pence >= 0),
  est_ai_cost_per_credit_pence integer not null default 30 check (est_ai_cost_per_credit_pence >= 0),
  est_payment_fee_bps integer not null default 150 check (est_payment_fee_bps between 0 and 1000),
  est_payment_fee_fixed_pence integer not null default 20 check (est_payment_fee_fixed_pence >= 0),
  updated_at timestamptz not null default now()
);

alter table public.partner_programme_settings enable row level security;
revoke all on table public.partner_programme_settings from anon, authenticated;
grant all on table public.partner_programme_settings to service_role;

insert into public.partner_programme_settings (id) values (1)
on conflict (id) do nothing;

-- ============================================================================
-- 3. Public Partner Applications (submitted, under_review, approved, rejected, suspended, withdrawn)
-- ============================================================================
create table if not exists public.partner_applications (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(trim(full_name)) between 2 and 140),
  email text not null check (length(trim(email)) between 5 and 200),
  creator_name text not null check (length(trim(creator_name)) between 2 and 140),
  primary_platform text not null check (length(trim(primary_platform)) between 2 and 60),
  social_urls jsonb not null default '[]'::jsonb,
  website_url text,
  audience_size text not null check (length(trim(audience_size)) between 1 and 60),
  content_category text not null check (length(trim(content_category)) between 2 and 80),
  country text not null default 'United Kingdom' check (length(trim(country)) between 2 and 80),
  proposed_collaboration text not null check (length(trim(proposed_collaboration)) between 10 and 2500),
  consent_privacy boolean not null default false check (consent_privacy = true),
  consent_terms boolean not null default false check (consent_terms = true),
  consent_disclosure boolean not null default false check (consent_disclosure = true),
  status text not null default 'submitted'
    check (status in ('submitted', 'under_review', 'approved', 'rejected', 'suspended', 'withdrawn')),
  source text not null default 'public' check (source in ('public', 'admin_invite')),
  internal_notes text,
  applicant_user_id uuid references auth.users (id) on delete set null,
  reviewed_by_user_id uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_partner_applications_status_created
  on public.partner_applications (status, created_at desc);

create index if not exists idx_partner_applications_email_lower
  on public.partner_applications (lower(email));

alter table public.partner_applications enable row level security;
revoke all on table public.partner_applications from anon, authenticated;
grant all on table public.partner_applications to service_role;

-- ============================================================================
-- 4. Approved Creator Accounts (1:1 with user_id when linked; creator-isolated)
-- ============================================================================
create table if not exists public.partner_creators (
  id uuid primary key default gen_random_uuid(),
  application_id uuid unique references public.partner_applications (id) on delete set null,
  user_id uuid unique references auth.users (id) on delete set null,
  full_name text not null,
  display_name text not null,
  email text not null,
  primary_platform text not null default 'YouTube',
  social_urls jsonb not null default '[]'::jsonb,
  website_url text,
  country text not null default 'United Kingdom',
  status text not null default 'pending_agreement'
    check (status in ('pending_agreement', 'active', 'suspended', 'withdrawn')),
  demo_report_credits integer not null default 0 check (demo_report_credits >= 0),
  demo_credits_redeemed integer not null default 0 check (demo_credits_redeemed >= 0),
  internal_notes text,
  created_by_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_partner_creators_email_lower
  on public.partner_creators (lower(email));

create index if not exists idx_partner_creators_status
  on public.partner_creators (status, created_at desc);

alter table public.partner_creators enable row level security;

drop policy if exists "Creators can view own partner profile" on public.partner_creators;
create policy "Creators can view own partner profile"
  on public.partner_creators
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.partner_creators from anon, authenticated;
grant select on table public.partner_creators to authenticated;
grant all on table public.partner_creators to service_role;

-- ============================================================================
-- 5. Versioned Commercial Agreements (individually negotiated; must be accepted)
-- ============================================================================
create table if not exists public.partner_agreements (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.partner_creators (id) on delete cascade,
  version integer not null check (version >= 1),
  status text not null default 'pending_acceptance'
    check (status in ('draft', 'pending_acceptance', 'active', 'superseded', 'revoked')),
  title text not null default 'Car AI Retail Partner Commercial Agreement',
  summary_notes text,
  attribution_window_days integer not null default 30 check (attribution_window_days between 1 and 365),
  holding_period_days integer not null default 14 check (holding_period_days between 0 and 180),
  minimum_payout_pence integer not null default 2500 check (minimum_payout_pence >= 0),
  first_purchase_only boolean not null default false,
  allow_repeat_purchases boolean not null default true,
  vat_rate_bps integer not null default 2000 check (vat_rate_bps between 0 and 3000),
  default_commission_type text not null default 'fixed_per_package'
    check (default_commission_type in ('fixed_per_package', 'fixed_per_credit', 'percent_net_revenue')),
  default_commission_value integer not null default 0 check (default_commission_value >= 0),
  default_discount_type text not null default 'none'
    check (default_discount_type in ('none', 'fixed_pence', 'percent_bps')),
  default_discount_value integer not null default 0 check (default_discount_value >= 0),
  -- Per-package retail rules keyed by retail package ID (single_check, bundle_2, bundle_3, etc.)
  package_rules jsonb not null default '{}'::jsonb,
  created_by_user_id uuid references auth.users (id) on delete set null,
  accepted_at timestamptz,
  accepted_by_user_id uuid references auth.users (id) on delete set null,
  accepted_ip_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (creator_id, version)
);

create index if not exists idx_partner_agreements_creator_status
  on public.partner_agreements (creator_id, status, version desc);

alter table public.partner_agreements enable row level security;

drop policy if exists "Creators can view own agreements" on public.partner_agreements;
create policy "Creators can view own agreements"
  on public.partner_agreements
  for select
  to authenticated
  using (
    exists (
      select 1 from public.partner_creators c
      where c.id = creator_id and c.user_id = (select auth.uid())
    )
  );

revoke all on table public.partner_agreements from anon, authenticated;
grant select on table public.partner_agreements to authenticated;
grant all on table public.partner_agreements to service_role;

-- ============================================================================
-- 6. Creator Campaigns, Promo Codes & Referral Links (multiple per creator)
-- ============================================================================
create table if not exists public.partner_campaigns (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.partner_creators (id) on delete cascade,
  agreement_id uuid references public.partner_agreements (id) on delete set null,
  name text not null check (length(trim(name)) between 2 and 140),
  referral_code text unique not null check (referral_code = upper(referral_code) and length(referral_code) between 2 and 32),
  promo_code text unique check (promo_code is null or (promo_code = upper(promo_code) and length(promo_code) between 2 and 32)),
  status text not null default 'draft'
    check (status in ('draft', 'active', 'paused', 'expired', 'suspended')),
  -- Strictly retail package IDs only
  eligible_packages text[] not null default array['single_check', 'bundle_2', 'bundle_3']::text[],
  discount_type text not null default 'none'
    check (discount_type in ('none', 'fixed_pence', 'percent_bps')),
  discount_value integer not null default 0 check (discount_value >= 0),
  package_discount_overrides jsonb not null default '{}'::jsonb,
  commission_overrides jsonb not null default '{}'::jsonb,
  starts_at timestamptz,
  expires_at timestamptz,
  max_redemptions integer check (max_redemptions is null or max_redemptions > 0),
  redemptions_count integer not null default 0 check (redemptions_count >= 0),
  first_purchase_only boolean not null default false,
  sponsorship_spend_pence integer not null default 0 check (sponsorship_spend_pence >= 0),
  sponsorship_cost_basis text not null default 'actual' check (sponsorship_cost_basis in ('estimated', 'actual')),
  stripe_coupon_id text,
  stripe_promotion_code_id text,
  notes text,
  created_by_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_partner_campaigns_creator
  on public.partner_campaigns (creator_id, status);

create index if not exists idx_partner_campaigns_promo
  on public.partner_campaigns (promo_code)
  where promo_code is not null;

alter table public.partner_campaigns enable row level security;

drop policy if exists "Creators can view own campaigns" on public.partner_campaigns;
create policy "Creators can view own campaigns"
  on public.partner_campaigns
  for select
  to authenticated
  using (
    exists (
      select 1 from public.partner_creators c
      where c.id = creator_id and c.user_id = (select auth.uid())
    )
  );

revoke all on table public.partner_campaigns from anon, authenticated;
grant select on table public.partner_campaigns to authenticated;
grant all on table public.partner_campaigns to service_role;

-- ============================================================================
-- 7. Acquisition Funnel Events & Persistent User Attribution (PII-isolated)
-- ============================================================================
create table if not exists public.partner_funnel_events (
  id bigint generated always as identity primary key,
  creator_id uuid references public.partner_creators (id) on delete set null,
  campaign_id uuid references public.partner_campaigns (id) on delete set null,
  referral_code text not null,
  session_key text,
  user_id uuid references auth.users (id) on delete set null,
  event_type text not null
    check (event_type in ('visit', 'free_check', 'registration', 'checkout_started', 'purchase_completed', 'report_delivered')),
  package_id text,
  platform text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  landing_path text,
  created_at timestamptz not null default now()
);

create index if not exists idx_partner_funnel_creator_created
  on public.partner_funnel_events (creator_id, event_type, created_at desc);

create index if not exists idx_partner_funnel_campaign_created
  on public.partner_funnel_events (campaign_id, event_type, created_at desc);

create index if not exists idx_partner_funnel_created
  on public.partner_funnel_events (created_at desc);

alter table public.partner_funnel_events enable row level security;
revoke all on table public.partner_funnel_events from anon, authenticated;
grant all on table public.partner_funnel_events to service_role;

create table if not exists public.user_referral_attributions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  creator_id uuid not null references public.partner_creators (id) on delete cascade,
  campaign_id uuid references public.partner_campaigns (id) on delete set null,
  referral_code text not null,
  promo_code text,
  captured_at timestamptz not null default now(),
  expires_at timestamptz not null,
  first_purchase_completed_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.user_referral_attributions enable row level security;
revoke all on table public.user_referral_attributions from anon, authenticated;
grant all on table public.user_referral_attributions to service_role;

-- ============================================================================
-- 8. Payout Statements & Authoritative Retail Commission Ledger
-- ============================================================================
create table if not exists public.partner_payouts (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.partner_creators (id) on delete restrict,
  statement_number text unique not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  currency text not null default 'gbp',
  total_commission_pence integer not null check (total_commission_pence >= 0),
  ledger_count integer not null default 0 check (ledger_count >= 0),
  status text not null default 'paid' check (status in ('draft', 'paid', 'void')),
  payment_reference text,
  payment_method text not null default 'bank_transfer',
  paid_at timestamptz,
  notes text,
  created_by_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_partner_payouts_creator
  on public.partner_payouts (creator_id, created_at desc);

alter table public.partner_payouts enable row level security;

drop policy if exists "Creators can view own payouts" on public.partner_payouts;
create policy "Creators can view own payouts"
  on public.partner_payouts
  for select
  to authenticated
  using (
    exists (
      select 1 from public.partner_creators c
      where c.id = creator_id and c.user_id = (select auth.uid())
    )
  );

revoke all on table public.partner_payouts from anon, authenticated;
grant select on table public.partner_payouts to authenticated;
grant all on table public.partner_payouts to service_role;

create table if not exists public.partner_commission_ledger (
  id uuid primary key default gen_random_uuid(),
  billing_event_id text unique not null references public.billing_events (event_id) on delete cascade,
  creator_id uuid not null references public.partner_creators (id) on delete restrict,
  campaign_id uuid references public.partner_campaigns (id) on delete set null,
  agreement_id uuid references public.partner_agreements (id) on delete set null,
  agreement_version integer not null default 1,
  buyer_user_id uuid references auth.users (id) on delete set null,
  stripe_payment_intent_id text,
  stripe_charge_id text,
  stripe_checkout_session_id text,
  package_id text not null
    check (package_id in ('single_check', 'bundle_2', 'bundle_3', 'buyer_pass', 'bundle_5', 'bundle_10')),
  report_credits_sold integer not null default 1 check (report_credits_sold >= 1),
  attribution_source text not null default 'referral_link'
    check (attribution_source in ('promo_code', 'referral_link', 'account_attribution')),
  promo_code_used text,
  gross_amount_pence integer not null default 0 check (gross_amount_pence >= 0),
  discount_pence integer not null default 0 check (discount_pence >= 0),
  net_paid_pence integer not null default 0 check (net_paid_pence >= 0),
  refunded_amount_pence integer not null default 0 check (refunded_amount_pence >= 0),
  vat_pence integer not null default 0 check (vat_pence >= 0),
  net_ex_vat_pence integer not null default 0 check (net_ex_vat_pence >= 0),
  commission_type text not null
    check (commission_type in ('fixed_per_package', 'fixed_per_credit', 'percent_net_revenue')),
  commission_rate_value integer not null default 0 check (commission_rate_value >= 0),
  commission_pence integer not null default 0 check (commission_pence >= 0),
  original_commission_pence integer not null default 0 check (original_commission_pence >= 0),
  supplier_cost_pence integer not null default 0 check (supplier_cost_pence >= 0),
  ai_cost_pence integer not null default 0 check (ai_cost_pence >= 0),
  payment_fee_pence integer not null default 0 check (payment_fee_pence >= 0),
  cost_basis text not null default 'estimated' check (cost_basis in ('estimated', 'actual')),
  currency text not null default 'gbp',
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'payable', 'paid', 'reversed', 'disputed')),
  payable_after timestamptz not null default (now() + interval '14 days'),
  payout_id uuid references public.partner_payouts (id) on delete set null,
  calculation_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_partner_ledger_creator_status
  on public.partner_commission_ledger (creator_id, status, created_at desc);

create index if not exists idx_partner_ledger_campaign_created
  on public.partner_commission_ledger (campaign_id, created_at desc);

create index if not exists idx_partner_ledger_pi
  on public.partner_commission_ledger (stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

create index if not exists idx_partner_ledger_charge
  on public.partner_commission_ledger (stripe_charge_id)
  where stripe_charge_id is not null;

-- Strictly service_role only (creators read anonymised projections via partner-portal Edge Function so buyer_user_id is never exposed!)
alter table public.partner_commission_ledger enable row level security;
revoke all on table public.partner_commission_ledger from anon, authenticated;
grant all on table public.partner_commission_ledger to service_role;

-- ============================================================================
-- 9. Auditable History of Approvals, Agreements & Commercial Changes
-- ============================================================================
create table if not exists public.partner_audit_log (
  id bigint generated always as identity primary key,
  actor_user_id uuid references auth.users (id) on delete set null,
  actor_role text not null default 'admin',
  entity_type text not null,
  entity_id text not null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_partner_audit_entity
  on public.partner_audit_log (entity_type, entity_id, created_at desc);

alter table public.partner_audit_log enable row level security;
revoke all on table public.partner_audit_log from anon, authenticated;
grant all on table public.partner_audit_log to service_role;

-- ============================================================================
-- 10. Atomic RPCs: Demo Credit Redemption & Refund/Chargeback Commission Reversal
-- ============================================================================
create or replace function public.redeem_creator_demo_credit(
  p_creator_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_creator public.partner_creators%rowtype;
  v_now timestamptz := now();
begin
  select * into v_creator
  from public.partner_creators
  where id = p_creator_id and user_id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'Partner account not found.');
  end if;

  if v_creator.status <> 'active' then
    return jsonb_build_object('ok', false, 'reason', 'Partner account must be active with an accepted agreement.');
  end if;

  if v_creator.demo_report_credits <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'No complimentary demonstration report credits available.');
  end if;

  update public.partner_creators
    set demo_report_credits = demo_report_credits - 1,
        demo_credits_redeemed = demo_credits_redeemed + 1,
        updated_at = v_now
    where id = p_creator_id;

  insert into public.profiles (id, plan_tier, buyer_pass_credits, billing_provider, updated_at)
  values (p_user_id, 'buyer_pass', 1, 'manual', v_now)
  on conflict (id) do update
    set plan_tier = case
          when public.profiles.plan_tier = 'trade_pro' then 'trade_pro'
          else 'buyer_pass'
        end,
        buyer_pass_credits = public.profiles.buyer_pass_credits + 1,
        updated_at = v_now;

  insert into public.partner_audit_log (actor_user_id, actor_role, entity_type, entity_id, action, details)
  values (
    p_user_id,
    'creator',
    'partner_creator',
    p_creator_id::text,
    'demo_credit_redeemed',
    jsonb_build_object('remainingDemoCredits', v_creator.demo_report_credits - 1)
  );

  return jsonb_build_object(
    'ok', true,
    'remainingDemoCredits', v_creator.demo_report_credits - 1
  );
end;
$$;

revoke all on function public.redeem_creator_demo_credit(uuid, uuid) from public, anon, authenticated;
grant execute on function public.redeem_creator_demo_credit(uuid, uuid) to service_role;

create or replace function public.adjust_partner_commission_for_refund_or_dispute(
  p_payment_intent_id text,
  p_charge_id text,
  p_event_type text,
  p_amount_refunded_pence integer default null,
  p_is_full_reversal boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.partner_commission_ledger%rowtype;
  v_now timestamptz := now();
  v_new_commission integer;
  v_remaining_ratio numeric;
begin
  if p_payment_intent_id is not null then
    select * into v_row
    from public.partner_commission_ledger
    where stripe_payment_intent_id = p_payment_intent_id
    for update
    limit 1;
  end if;

  if not found and p_charge_id is not null then
    select * into v_row
    from public.partner_commission_ledger
    where stripe_charge_id = p_charge_id
    for update
    limit 1;
  end if;

  if not found then
    return jsonb_build_object('ok', true, 'matched', false);
  end if;

  if p_event_type like 'charge.dispute.%' then
    update public.partner_commission_ledger
      set status = 'disputed',
          commission_pence = 0,
          calculation_snapshot = calculation_snapshot || jsonb_build_object('disputeEvent', p_event_type, 'disputedAt', v_now),
          updated_at = v_now
      where id = v_row.id;
    return jsonb_build_object('ok', true, 'matched', true, 'status', 'disputed', 'commissionPence', 0);
  end if;

  if p_is_full_reversal or v_row.net_paid_pence <= 0 or coalesce(p_amount_refunded_pence, v_row.net_paid_pence) >= v_row.net_paid_pence then
    update public.partner_commission_ledger
      set status = 'reversed',
          refunded_amount_pence = v_row.net_paid_pence,
          commission_pence = 0,
          calculation_snapshot = calculation_snapshot || jsonb_build_object('refundType', 'full', 'refundedAt', v_now),
          updated_at = v_now
      where id = v_row.id;
    return jsonb_build_object('ok', true, 'matched', true, 'status', 'reversed', 'commissionPence', 0);
  else
    -- Partial refund: reduce commission proportionally to remaining non-refunded revenue
    v_remaining_ratio := greatest(0, (v_row.net_paid_pence - greatest(0, coalesce(p_amount_refunded_pence, 0)))::numeric / v_row.net_paid_pence::numeric);
    v_new_commission := round(v_row.original_commission_pence * v_remaining_ratio);

    update public.partner_commission_ledger
      set refunded_amount_pence = greatest(0, coalesce(p_amount_refunded_pence, 0)),
          commission_pence = greatest(0, v_new_commission),
          calculation_snapshot = calculation_snapshot || jsonb_build_object(
            'refundType', 'partial',
            'amountRefundedPence', coalesce(p_amount_refunded_pence, 0),
            'remainingRatio', v_remaining_ratio,
            'adjustedCommissionPence', greatest(0, v_new_commission),
            'adjustedAt', v_now
          ),
          updated_at = v_now
      where id = v_row.id;
    return jsonb_build_object('ok', true, 'matched', true, 'status', v_row.status, 'commissionPence', greatest(0, v_new_commission));
  end if;
end;
$$;

revoke all on function public.adjust_partner_commission_for_refund_or_dispute(text, text, text, integer, boolean) from public, anon, authenticated;
grant execute on function public.adjust_partner_commission_for_refund_or_dispute(text, text, text, integer, boolean) to service_role;
