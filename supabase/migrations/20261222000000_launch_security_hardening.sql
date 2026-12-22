-- ============================================================================
-- Car AI — Critical Security & Production Launch Hardening Migration
-- Additive, non-destructive, idempotent. Preserves all consumer, Android,
-- B2B trade, and DealShield partner functionality.
-- ============================================================================

-- 1. Operational spend circuit-breaker & alerting configuration (service_role only)
create table if not exists public.operational_spend_controls (
  id integer primary key default 1 check (id = 1),
  daily_supplier_spend_cap_pence integer not null default 25000 check (daily_supplier_spend_cap_pence >= 0),
  alert_threshold_pct integer not null default 80 check (alert_threshold_pct between 1 and 100),
  paid_lookups_paused boolean not null default false,
  pause_reason text,
  updated_at timestamptz not null default now()
);

alter table public.operational_spend_controls enable row level security;
revoke all on table public.operational_spend_controls from anon, authenticated;
grant all on table public.operational_spend_controls to service_role;

insert into public.operational_spend_controls (id, daily_supplier_spend_cap_pence, alert_threshold_pct, paid_lookups_paused)
values (1, 25000, 80, false)
on conflict (id) do nothing;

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

  if v_ctrl.daily_supplier_spend_cap_pence > 0 and v_projected > v_ctrl.daily_supplier_spend_cap_pence then
    return jsonb_build_object(
      'allowed', false,
      'capExceeded', true,
      'todaySpendPence', v_today_spend,
      'dailyCapPence', v_ctrl.daily_supplier_spend_cap_pence,
      'reason', 'Daily operational supplier spend ceiling reached. Please try again shortly or contact support.'
    );
  end if;

  return jsonb_build_object(
    'allowed', true,
    'todaySpendPence', v_today_spend,
    'dailyCapPence', v_ctrl.daily_supplier_spend_cap_pence,
    'alertTriggered', (
      v_ctrl.daily_supplier_spend_cap_pence > 0
      and (v_projected * 100.0 / v_ctrl.daily_supplier_spend_cap_pence) >= v_ctrl.alert_threshold_pct
    )
  );
end;
$$;

revoke all on function public.check_operational_spend_cap(numeric) from public, anon, authenticated;
grant execute on function public.check_operational_spend_cap(numeric) to service_role;

-- 2. Atomic two-phase consumer credit reservations (prevents concurrent double-spend & failed-call burns)
create table if not exists public.consumer_credit_reservations (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  vrm text not null check (vrm = upper(regexp_replace(vrm, '\s+', '', 'g')) and length(vrm) between 2 and 8),
  request_id text not null check (length(trim(request_id)) between 1 and 160),
  operation text not null default 'paid_check',
  plan_tier_at_reserve text not null check (plan_tier_at_reserve in ('buyer_pass', 'trade_pro')),
  credit_debited boolean not null default true,
  status text not null default 'reserved' check (status in ('reserved', 'committed', 'released', 'expired')),
  release_reason text,
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_consumer_credit_res_user_req
  on public.consumer_credit_reservations (user_id, request_id);

-- Only one active reservation per (user_id, vrm) at a time so parallel provenance/salvage/osint
-- calls for the SAME vehicle share a single reservation and never double-charge the customer.
create unique index if not exists idx_consumer_credit_res_active_vrm
  on public.consumer_credit_reservations (user_id, vrm)
  where status = 'reserved';

create index if not exists idx_consumer_credit_res_user_status
  on public.consumer_credit_reservations (user_id, status, expires_at);

alter table public.consumer_credit_reservations enable row level security;
revoke all on table public.consumer_credit_reservations from anon, authenticated;
grant all on table public.consumer_credit_reservations to service_role;

-- Atomic Phase 1: Reserve credit BEFORE calling any paid supplier API
create or replace function public.reserve_consumer_vehicle_credit(
  p_user_id uuid,
  p_vrm text,
  p_request_id text,
  p_operation text default 'paid_check',
  p_trade_pro_monthly_cap integer default 40
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_norm_vrm text := upper(regexp_replace(coalesce(p_vrm, ''), '\s+', '', 'g'));
  v_req_id text := left(trim(coalesce(p_request_id, '')), 160);
  v_profile public.profiles%rowtype;
  v_existing_res public.consumer_credit_reservations%rowtype;
  v_expired_row record;
  v_already_unlocked boolean;
  v_now timestamptz := now();
  v_month_start timestamptz := date_trunc('month', v_now);
  v_used integer;
  v_new_res_id bigint;
begin
  if p_user_id is null or length(v_norm_vrm) < 2 or length(v_norm_vrm) > 8 then
    return jsonb_build_object('allowed', false, 'reason', 'Invalid user or vehicle registration.');
  end if;

  if length(v_req_id) = 0 then
    v_req_id := p_operation || ':' || v_norm_vrm || ':' || extract(epoch from v_now)::text;
  end if;

  -- Serialize all credit operations for this user via FOR UPDATE lock on profiles
  select * into v_profile
  from public.profiles
  where id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('allowed', false, 'reason', 'Account profile not found.');
  end if;

  -- Recover any expired stale reservations (>5 min old without commit) and refund their debited credit
  for v_expired_row in
    select id, plan_tier_at_reserve, credit_debited, vrm
    from public.consumer_credit_reservations
    where user_id = p_user_id
      and status = 'reserved'
      and expires_at < v_now
    for update
  loop
    update public.consumer_credit_reservations
      set status = 'expired',
          release_reason = 'reservation_ttl_expired',
          updated_at = v_now
      where id = v_expired_row.id;

    if v_expired_row.credit_debited and not exists (
      select 1 from public.user_unlocked_vehicles
      where user_id = p_user_id and vrm = v_expired_row.vrm
    ) then
      if v_expired_row.plan_tier_at_reserve = 'buyer_pass' then
        update public.profiles
          set buyer_pass_credits = buyer_pass_credits + 1, updated_at = v_now
          where id = p_user_id;
        v_profile.buyer_pass_credits := v_profile.buyer_pass_credits + 1;
      elsif v_expired_row.plan_tier_at_reserve = 'trade_pro' then
        update public.profiles
          set trade_pro_monthly_used = greatest(0, trade_pro_monthly_used - 1), updated_at = v_now
          where id = p_user_id;
        v_profile.trade_pro_monthly_used := greatest(0, v_profile.trade_pro_monthly_used - 1);
      end if;
    end if;
  end loop;

  -- Already permanently unlocked for this user + VRM: 0 credit cost
  select exists (
    select 1 from public.user_unlocked_vehicles
    where user_id = p_user_id and vrm = v_norm_vrm
  ) into v_already_unlocked;

  if v_already_unlocked then
    return jsonb_build_object(
      'allowed', true,
      'alreadyUnlocked', true,
      'sharedReservation', false,
      'reservationId', null,
      'planTier', v_profile.plan_tier,
      'remainingCredits', v_profile.buyer_pass_credits
    );
  end if;

  -- Idempotency: exact same request_id already processed for this user
  select * into v_existing_res
  from public.consumer_credit_reservations
  where user_id = p_user_id and request_id = v_req_id
  limit 1;

  if found then
    if v_existing_res.status in ('reserved', 'committed') then
      return jsonb_build_object(
        'allowed', true,
        'alreadyUnlocked', v_existing_res.status = 'committed',
        'sharedReservation', true,
        'duplicate', true,
        'reservationId', v_existing_res.id,
        'planTier', v_profile.plan_tier,
        'remainingCredits', v_profile.buyer_pass_credits
      );
    end if;
  end if;

  -- Parallel in-flight calls (e.g. provenance + salvage + osint) for the SAME VRM share one reservation
  select * into v_existing_res
  from public.consumer_credit_reservations
  where user_id = p_user_id and vrm = v_norm_vrm and status = 'reserved'
  limit 1;

  if found then
    return jsonb_build_object(
      'allowed', true,
      'alreadyUnlocked', false,
      'sharedReservation', true,
      'reservationId', v_existing_res.id,
      'planTier', v_profile.plan_tier,
      'remainingCredits', v_profile.buyer_pass_credits
    );
  end if;

  -- Reject expired subscriptions
  if v_profile.plan_expires_at is not null and v_profile.plan_expires_at < v_now then
    update public.profiles
      set plan_tier = 'free', updated_at = v_now
      where id = p_user_id;
    return jsonb_build_object(
      'allowed', false,
      'reason', 'Your Car AI plan has expired. Please renew or purchase report credits to continue.'
    );
  end if;

  -- Trade Pro fair-use cap reservation
  if v_profile.plan_tier = 'trade_pro' then
    v_used := case
      when v_profile.trade_pro_period_start < v_month_start then 0
      else v_profile.trade_pro_monthly_used
    end;

    if v_used >= p_trade_pro_monthly_cap then
      return jsonb_build_object(
        'allowed', false,
        'reason', format('Trade Pro monthly fair-use cap (%s full reports) reached.', p_trade_pro_monthly_cap)
      );
    end if;

    update public.profiles
      set trade_pro_monthly_used = v_used + 1,
          trade_pro_period_start = v_month_start,
          updated_at = v_now
      where id = p_user_id;

    insert into public.consumer_credit_reservations (
      user_id, vrm, request_id, operation, plan_tier_at_reserve, credit_debited, status
    ) values (
      p_user_id, v_norm_vrm, v_req_id, coalesce(p_operation, 'paid_check'), 'trade_pro', true, 'reserved'
    )
    returning id into v_new_res_id;

    return jsonb_build_object(
      'allowed', true,
      'alreadyUnlocked', false,
      'sharedReservation', false,
      'reservationId', v_new_res_id,
      'planTier', 'trade_pro',
      'tradeProUsed', v_used + 1,
      'tradeProLimit', p_trade_pro_monthly_cap
    );
  end if;

  -- Buyer Pass / consumer credit bundle reservation
  if v_profile.plan_tier = 'buyer_pass' or v_profile.buyer_pass_credits > 0 then
    if v_profile.buyer_pass_credits <= 0 then
      return jsonb_build_object(
        'allowed', false,
        'reason', 'No report credits remaining. Purchase a vehicle check bundle to unlock full reports.'
      );
    end if;

    update public.profiles
      set buyer_pass_credits = buyer_pass_credits - 1,
          updated_at = v_now
      where id = p_user_id;

    insert into public.consumer_credit_reservations (
      user_id, vrm, request_id, operation, plan_tier_at_reserve, credit_debited, status
    ) values (
      p_user_id, v_norm_vrm, v_req_id, coalesce(p_operation, 'paid_check'), 'buyer_pass', true, 'reserved'
    )
    returning id into v_new_res_id;

    return jsonb_build_object(
      'allowed', true,
      'alreadyUnlocked', false,
      'sharedReservation', false,
      'reservationId', v_new_res_id,
      'planTier', 'buyer_pass',
      'remainingCredits', v_profile.buyer_pass_credits - 1
    );
  end if;

  return jsonb_build_object(
    'allowed', false,
    'reason', 'Purchase a Car AI report (from £14.99/car in a 3-car bundle, or £19.99 single check) to unlock official provenance, salvage history, valuation & full inspection guide.'
  );
end;
$$;

revoke all on function public.reserve_consumer_vehicle_credit(uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.reserve_consumer_vehicle_credit(uuid, text, text, text, integer) to service_role;

-- Atomic Phase 2A: Commit reservation after supplier data succeeds
create or replace function public.commit_consumer_credit_reservation(
  p_reservation_id bigint,
  p_vin text default null,
  p_make text default null,
  p_year integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.consumer_credit_reservations%rowtype;
  v_now timestamptz := now();
begin
  select * into v_res
  from public.consumer_credit_reservations
  where id = p_reservation_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'Reservation not found.');
  end if;

  if v_res.status = 'committed' then
    return jsonb_build_object('ok', true, 'alreadyCommitted', true);
  end if;

  if v_res.status <> 'reserved' then
    return jsonb_build_object('ok', false, 'reason', format('Cannot commit reservation in status %s.', v_res.status));
  end if;

  insert into public.user_unlocked_vehicles (user_id, vrm, vin, make, year_of_manufacture)
  values (v_res.user_id, v_res.vrm, p_vin, p_make, p_year)
  on conflict (user_id, vrm) do update
    set vin = coalesce(excluded.vin, public.user_unlocked_vehicles.vin),
        make = coalesce(excluded.make, public.user_unlocked_vehicles.make),
        year_of_manufacture = coalesce(excluded.year_of_manufacture, public.user_unlocked_vehicles.year_of_manufacture);

  update public.consumer_credit_reservations
    set status = 'committed',
        updated_at = v_now
    where id = p_reservation_id;

  return jsonb_build_object('ok', true, 'committed', true, 'vrm', v_res.vrm);
end;
$$;

revoke all on function public.commit_consumer_credit_reservation(bigint, text, text, integer) from public, anon, authenticated;
grant execute on function public.commit_consumer_credit_reservation(bigint, text, text, integer) to service_role;

-- Atomic Phase 2B: Release & refund reservation when upstream supplier fails
create or replace function public.release_consumer_credit_reservation(
  p_reservation_id bigint,
  p_reason text default 'supplier_failure'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.consumer_credit_reservations%rowtype;
  v_now timestamptz := now();
begin
  select * into v_res
  from public.consumer_credit_reservations
  where id = p_reservation_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'Reservation not found.');
  end if;

  if v_res.status <> 'reserved' then
    return jsonb_build_object('ok', true, 'alreadyFinalised', true, 'status', v_res.status);
  end if;

  -- Lock profile row before refunding
  perform 1 from public.profiles where id = v_res.user_id for update;

  update public.consumer_credit_reservations
    set status = 'released',
        release_reason = left(coalesce(p_reason, 'supplier_failure'), 200),
        updated_at = v_now
    where id = p_reservation_id;

  if v_res.credit_debited and not exists (
    select 1 from public.user_unlocked_vehicles
    where user_id = v_res.user_id and vrm = v_res.vrm
  ) then
    if v_res.plan_tier_at_reserve = 'buyer_pass' then
      update public.profiles
        set buyer_pass_credits = buyer_pass_credits + 1, updated_at = v_now
        where id = v_res.user_id;
    elsif v_res.plan_tier_at_reserve = 'trade_pro' then
      update public.profiles
        set trade_pro_monthly_used = greatest(0, trade_pro_monthly_used - 1), updated_at = v_now
        where id = v_res.user_id;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'refunded', true);
end;
$$;

revoke all on function public.release_consumer_credit_reservation(bigint, text) from public, anon, authenticated;
grant execute on function public.release_consumer_credit_reservation(bigint, text) to service_role;

-- Ensure existing RPCs are strictly restricted to service_role
grant execute on function public.consume_paid_vehicle_unlock(uuid, text, text, text, integer, integer) to service_role;
grant execute on function public.check_user_rate_limit(uuid, text, integer) to service_role;

-- 3. Billing event reconciliation, out-of-order protection, refunds, chargebacks & atomic Play verify
alter table public.profiles
  add column if not exists last_stripe_event_at timestamptz;

alter table public.billing_events
  add column if not exists stripe_payment_intent_id text,
  add column if not exists stripe_charge_id text,
  add column if not exists amount_pence integer,
  add column if not exists credits_granted integer not null default 0,
  add column if not exists event_created_at timestamptz;

create index if not exists idx_billing_events_pi
  on public.billing_events (stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

create index if not exists idx_billing_events_charge
  on public.billing_events (stripe_charge_id)
  where stripe_charge_id is not null;

-- Allow reversed_chargeback on affiliate_conversions alongside reversed_refund
alter table public.affiliate_conversions
  drop constraint if exists affiliate_conversions_status_check;

alter table public.affiliate_conversions
  add constraint affiliate_conversions_status_check
  check (status in ('pending', 'approved', 'paid', 'reversed_refund', 'reversed_chargeback'));

-- Drop legacy 9-arg overload first so PostgREST never hits PGRST203 ambiguity
drop function if exists public.process_stripe_billing_event(
  text, uuid, text, text, text, text, integer, timestamptz, jsonb
);

-- Upgrade process_stripe_billing_event with reconciliation metadata & out-of-order subscription guard
create or replace function public.process_stripe_billing_event(
  p_event_id text,
  p_user_id uuid,
  p_stripe_customer_id text,
  p_stripe_subscription_id text,
  p_event_type text,
  p_plan_tier text,
  p_credits_delta integer default 0,
  p_plan_expires_at timestamptz default null,
  p_payload jsonb default '{}'::jsonb,
  p_stripe_payment_intent_id text default null,
  p_stripe_charge_id text default null,
  p_amount_pence integer default null,
  p_event_created_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_resolved_user_id uuid := p_user_id;
  v_existing_profile public.profiles%rowtype;
  v_now timestamptz := now();
  v_event_ts timestamptz := coalesce(p_event_created_at, v_now);
  v_is_subscription_event boolean := p_event_type in ('customer.subscription.updated', 'customer.subscription.deleted', 'invoice.payment_failed');
  v_stale_out_of_order boolean := false;
begin
  if exists (select 1 from public.billing_events where event_id = p_event_id) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  if v_resolved_user_id is null and p_stripe_customer_id is not null then
    select id into v_resolved_user_id
    from public.profiles
    where stripe_customer_id = p_stripe_customer_id
    limit 1;
  end if;

  if v_resolved_user_id is null and p_stripe_subscription_id is not null then
    select id into v_resolved_user_id
    from public.profiles
    where stripe_subscription_id = p_stripe_subscription_id
    limit 1;
  end if;

  if v_resolved_user_id is not null then
    select * into v_existing_profile
    from public.profiles
    where id = v_resolved_user_id
    for update;

    if found and v_is_subscription_event
       and v_existing_profile.last_stripe_event_at is not null
       and v_event_ts < v_existing_profile.last_stripe_event_at then
      v_stale_out_of_order := true;
    end if;

    if not v_stale_out_of_order and p_plan_tier is not null then
      insert into public.profiles (
        id,
        plan_tier,
        buyer_pass_credits,
        billing_provider,
        stripe_customer_id,
        stripe_subscription_id,
        plan_expires_at,
        last_stripe_event_at,
        updated_at
      )
      values (
        v_resolved_user_id,
        p_plan_tier,
        greatest(0, p_credits_delta),
        'stripe',
        p_stripe_customer_id,
        p_stripe_subscription_id,
        p_plan_expires_at,
        case when v_is_subscription_event then v_event_ts else null end,
        v_now
      )
      on conflict (id) do update
        set plan_tier = case
              when public.profiles.plan_tier = 'trade_pro' and excluded.plan_tier = 'buyer_pass'
                then 'trade_pro'
              when p_event_type = 'customer.subscription.deleted' and public.profiles.buyer_pass_credits > 0
                then 'buyer_pass'
              else excluded.plan_tier
            end,
            buyer_pass_credits = public.profiles.buyer_pass_credits + greatest(0, p_credits_delta),
            billing_provider = 'stripe',
            stripe_customer_id = coalesce(excluded.stripe_customer_id, public.profiles.stripe_customer_id),
            stripe_subscription_id = case
              when p_event_type = 'customer.subscription.deleted' then null
              else coalesce(excluded.stripe_subscription_id, public.profiles.stripe_subscription_id)
            end,
            plan_expires_at = case
              when p_event_type = 'checkout.session.completed' and excluded.plan_tier = 'buyer_pass'
                then public.profiles.plan_expires_at
              else p_plan_expires_at
            end,
            last_stripe_event_at = case
              when v_is_subscription_event
                then greatest(coalesce(public.profiles.last_stripe_event_at, v_event_ts), v_event_ts)
              else public.profiles.last_stripe_event_at
            end,
            updated_at = v_now;
    end if;
  end if;

  insert into public.billing_events (
    event_id, provider, user_id, event_type, plan_tier, payload,
    stripe_payment_intent_id, stripe_charge_id, amount_pence, credits_granted, event_created_at
  ) values (
    p_event_id, 'stripe', v_resolved_user_id, p_event_type, p_plan_tier, p_payload,
    p_stripe_payment_intent_id, p_stripe_charge_id, p_amount_pence,
    case when v_stale_out_of_order then 0 else greatest(0, p_credits_delta) end,
    v_event_ts
  );

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'staleOutOfOrder', v_stale_out_of_order,
    'userId', v_resolved_user_id,
    'planTier', p_plan_tier
  );
end;
$$;

revoke all on function public.process_stripe_billing_event(text, uuid, text, text, text, text, integer, timestamptz, jsonb, text, text, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.process_stripe_billing_event(text, uuid, text, text, text, text, integer, timestamptz, jsonb, text, text, integer, timestamptz) to service_role;

-- Atomic refund & chargeback handler (revokes unused credits/plan & reverses affiliate commissions)
create or replace function public.process_stripe_refund_or_dispute(
  p_event_id text,
  p_event_type text,
  p_payment_intent_id text,
  p_charge_id text,
  p_is_full_reversal boolean default true,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orig public.billing_events%rowtype;
  v_revoked_credits integer := 0;
  v_affiliate_status text := case
    when p_event_type like 'charge.dispute.%' then 'reversed_chargeback'
    else 'reversed_refund'
  end;
  v_now timestamptz := now();
begin
  if exists (select 1 from public.billing_events where event_id = p_event_id) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  -- Locate original purchase event by payment_intent or charge_id
  if p_payment_intent_id is not null then
    select * into v_orig
    from public.billing_events
    where stripe_payment_intent_id = p_payment_intent_id
      and event_type in ('checkout.session.completed', 'checkout.session.async_payment_succeeded')
    order by processed_at desc
    limit 1;
  end if;

  if not found and p_charge_id is not null then
    select * into v_orig
    from public.billing_events
    where stripe_charge_id = p_charge_id
      and event_type in ('checkout.session.completed', 'checkout.session.async_payment_succeeded')
    order by processed_at desc
    limit 1;
  end if;

  if v_orig.user_id is not null and p_is_full_reversal then
    perform 1 from public.profiles where id = v_orig.user_id for update;

    if v_orig.credits_granted > 0 then
      update public.profiles
        set buyer_pass_credits = greatest(0, buyer_pass_credits - v_orig.credits_granted),
            plan_tier = case
              when plan_tier = 'buyer_pass' and greatest(0, buyer_pass_credits - v_orig.credits_granted) = 0
                then 'free'
              else plan_tier
            end,
            updated_at = v_now
        where id = v_orig.user_id;
      v_revoked_credits := v_orig.credits_granted;
    elsif v_orig.plan_tier = 'trade_pro' then
      update public.profiles
        set plan_tier = case when buyer_pass_credits > 0 then 'buyer_pass' else 'free' end,
            plan_expires_at = v_now,
            updated_at = v_now
        where id = v_orig.user_id;
    end if;
  end if;

  -- Reverse any affiliate commission linked to this payment intent or charge
  if p_payment_intent_id is not null then
    update public.affiliate_conversions
      set status = v_affiliate_status, updated_at = v_now
      where stripe_payment_intent_id = p_payment_intent_id
        and status in ('pending', 'approved');
  elsif p_charge_id is not null then
    update public.affiliate_conversions
      set status = v_affiliate_status, updated_at = v_now
      where stripe_charge_id = p_charge_id
        and status in ('pending', 'approved');
  end if;

  insert into public.billing_events (
    event_id, provider, user_id, event_type, plan_tier, payload,
    stripe_payment_intent_id, stripe_charge_id, credits_granted
  ) values (
    p_event_id, 'stripe', v_orig.user_id, p_event_type, v_orig.plan_tier, p_payload,
    p_payment_intent_id, p_charge_id, -v_revoked_credits
  );

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'userId', v_orig.user_id,
    'revokedCredits', v_revoked_credits,
    'affiliateStatus', v_affiliate_status
  );
end;
$$;

revoke all on function public.process_stripe_refund_or_dispute(text, text, text, text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.process_stripe_refund_or_dispute(text, text, text, text, boolean, jsonb) to service_role;

-- Atomic Google Play receipt redemption RPC (eliminates credit overwrite & replay race)
create or replace function public.process_play_billing_event(
  p_event_id text,
  p_user_id uuid,
  p_purchase_token text,
  p_event_type text,
  p_plan_tier text,
  p_credits_delta integer default 0,
  p_plan_expires_at timestamptz default null,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.billing_events%rowtype;
  v_now timestamptz := now();
begin
  -- Advisory lock on event_id hash prevents concurrent double-redemption race
  perform pg_advisory_xact_lock(hashtext(p_event_id));

  select * into v_existing
  from public.billing_events
  where event_id = p_event_id
  limit 1;

  if found then
    if v_existing.user_id is not null and v_existing.user_id <> p_user_id then
      return jsonb_build_object('ok', false, 'conflict', true, 'reason', 'Purchase token already linked to another account.');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'planTier', v_existing.plan_tier);
  end if;

  insert into public.profiles (
    id, plan_tier, buyer_pass_credits, billing_provider, play_purchase_token, plan_expires_at, updated_at
  ) values (
    p_user_id, p_plan_tier, greatest(0, p_credits_delta), 'google_play', p_purchase_token, p_plan_expires_at, v_now
  )
  on conflict (id) do update
    set plan_tier = case
          when public.profiles.plan_tier = 'trade_pro' and excluded.plan_tier = 'buyer_pass'
            then 'trade_pro'
          else excluded.plan_tier
        end,
        buyer_pass_credits = public.profiles.buyer_pass_credits + greatest(0, p_credits_delta),
        billing_provider = 'google_play',
        play_purchase_token = p_purchase_token,
        plan_expires_at = coalesce(p_plan_expires_at, public.profiles.plan_expires_at),
        updated_at = v_now;

  insert into public.billing_events (
    event_id, provider, user_id, event_type, plan_tier, payload, credits_granted
  ) values (
    p_event_id, 'google_play', p_user_id, p_event_type, p_plan_tier, p_payload, greatest(0, p_credits_delta)
  );

  return jsonb_build_object('ok', true, 'duplicate', false, 'planTier', p_plan_tier);
end;
$$;

revoke all on function public.process_play_billing_event(text, uuid, text, text, text, integer, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.process_play_billing_event(text, uuid, text, text, text, integer, timestamptz, jsonb) to service_role;

-- 4. Report integrity & anti-forgery enforcement on public.user_reports
alter table public.user_reports
  add column if not exists generated_by_server boolean not null default false,
  add column if not exists provenance_verified_at timestamptz;

create or replace function public.enforce_user_reports_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
  v_norm_vrm text := upper(regexp_replace(coalesce(new.normalised_vrm, ''), '\s+', '', 'g'));
begin
  -- Always normalise VRM
  new.normalised_vrm := v_norm_vrm;

  -- Never allow demonstration/mock/sandbox data into genuine customer reports
  if coalesce((new.report_snapshot->'vehicleData'->>'isDemoData')::boolean, false)
     or coalesce((new.report_snapshot->'provenanceData'->>'isDemoData')::boolean, false)
     or coalesce((new.report_snapshot->'provenanceData'->>'sandboxMode')::boolean, false)
     or coalesce((new.report_snapshot->'salvageData'->>'isDemoData')::boolean, false)
     or coalesce((new.report_snapshot->'salvageData'->>'sandboxMode')::boolean, false) then
    raise exception 'Demo or sandbox vehicle data cannot be stored as a customer report.'
      using errcode = '22023';
  end if;

  -- Client-originated inserts cannot forge paid reports for un-unlocked vehicles or claim server generation
  if v_role <> 'service_role' then
    new.generated_by_server := false;

    if new.is_paid = true then
      if not exists (
        select 1 from public.user_unlocked_vehicles
        where user_id = new.user_id and vrm = v_norm_vrm
      ) then
        raise exception 'Cannot store a paid report for a vehicle registration that has not been unlocked on your account.'
          using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_user_reports_integrity on public.user_reports;
create trigger trg_enforce_user_reports_integrity
  before insert on public.user_reports
  for each row execute function public.enforce_user_reports_integrity();

-- 5. Synchronise authoritative consumer pricing catalogue in public.report_packages
insert into public.report_packages (
  id, name, tagline, plan_tier, credits, monthly_cap, price_pence, currency, billing_interval,
  is_active, is_featured, stripe_configured, sort_order, features
) values
  (
    'single_check',
    'Check 1 car',
    'Best when you already have your eye on one car.',
    'buyer_pass',
    1,
    null,
    1999,
    'GBP',
    'one_off',
    true,
    false,
    true,
    5,
    '["Experian finance, stolen & MIAFTR write-off checks","SalvageGuide UK salvage auction history & photos","Auto Trader retail, private & trade valuation","Full AI pre-purchase guide & estimated UK repair costs","Web advert history & Gemini Vision plate matching","Downloadable multi-page PDF report"]'::jsonb
  ),
  (
    'bundle_2',
    'Check 2 cars',
    'Great for comparing two shortlisted options side by side (Save 15%).',
    'buyer_pass',
    2,
    null,
    3398,
    'GBP',
    'one_off',
    true,
    false,
    true,
    8,
    '["2 full UK vehicle credits (£16.99 per report)","Experian finance, stolen & MIAFTR write-off checks","SalvageGuide UK salvage auction history & photos","Auto Trader retail, private & trade valuation","Full AI pre-purchase guide & estimated UK repair costs","Downloadable multi-page PDF report"]'::jsonb
  ),
  (
    'bundle_3',
    'Check 3 cars',
    'Most flexible pack if the first car turns up a surprise (Save 25%).',
    'buyer_pass',
    3,
    null,
    4497,
    'GBP',
    'one_off',
    true,
    true,
    true,
    9,
    '["3 full UK vehicle credits (£14.99 per report)","Experian finance, stolen & MIAFTR write-off checks","SalvageGuide UK salvage auction history & photos","Auto Trader retail, private & trade valuation","Full AI pre-purchase guide & estimated UK repair costs","Downloadable multi-page PDF report"]'::jsonb
  )
on conflict (id) do update
  set name = excluded.name,
      tagline = excluded.tagline,
      credits = excluded.credits,
      price_pence = excluded.price_pence,
      is_active = excluded.is_active,
      is_featured = excluded.is_featured,
      stripe_configured = excluded.stripe_configured,
      sort_order = excluded.sort_order,
      features = excluded.features,
      updated_at = now();
