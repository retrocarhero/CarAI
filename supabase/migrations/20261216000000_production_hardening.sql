-- ============================================================================
-- Car AI Production Hardening Migration
-- Fixes Audit Findings: #1, #2, #3, #4, #5, #6, #9, #15, #16, #17, #33
-- ============================================================================

-- 1. Extend profiles with Trade Pro monthly fair-use counters & unique Play token
alter table public.profiles
  add column if not exists trade_pro_monthly_used integer not null default 0 check (trade_pro_monthly_used >= 0),
  add column if not exists trade_pro_period_start timestamptz not null default date_trunc('month', now());

create unique index if not exists idx_profiles_play_purchase_token_unique
  on public.profiles (play_purchase_token)
  where play_purchase_token is not null;

-- 2. Extend cache tables with vehicle identity metadata (prevents cherished plate transfer bleed)
alter table public.vehicle_salvage_cache
  add column if not exists vin text,
  add column if not exists make text,
  add column if not exists year_of_manufacture integer;

alter table public.vehicle_provenance_cache
  add column if not exists vin text,
  add column if not exists make text,
  add column if not exists year_of_manufacture integer;

-- 3. Per-VRM unlock ledger (enforces Buyer Pass 3-report limit idempotently; repeat views are free)
create table if not exists public.user_unlocked_vehicles (
  user_id uuid not null references auth.users (id) on delete cascade,
  vrm text not null,
  vin text,
  make text,
  year_of_manufacture integer,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, vrm)
);

create index if not exists idx_user_unlocked_vehicles_user
  on public.user_unlocked_vehicles (user_id, unlocked_at desc);

alter table public.user_unlocked_vehicles enable row level security;

drop policy if exists "Users can read own unlocked vehicles" on public.user_unlocked_vehicles;
create policy "Users can read own unlocked vehicles"
  on public.user_unlocked_vehicles
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

revoke insert, update, delete on table public.user_unlocked_vehicles from anon, authenticated;
grant select on table public.user_unlocked_vehicles to authenticated;

-- 4. Permanent, immutable customer report storage (cloud history + audit reproducibility)
create table if not exists public.user_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  vrm text not null,
  normalised_vrm text not null,
  make text not null default 'UNKNOWN',
  model text not null default '',
  colour text not null default '',
  year_of_manufacture integer,
  is_paid boolean not null default false,
  red_flag_count integer not null default 0,
  critical_flag_count integer not null default 0,
  source text not null default 'manual',
  report_snapshot jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_reports_user_created
  on public.user_reports (user_id, created_at desc);

create index if not exists idx_user_reports_user_vrm
  on public.user_reports (user_id, normalised_vrm);

alter table public.user_reports enable row level security;

drop policy if exists "Users can read own reports" on public.user_reports;
create policy "Users can read own reports"
  on public.user_reports
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert own reports" on public.user_reports;
create policy "Users can insert own reports"
  on public.user_reports
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete own free reports" on public.user_reports;
create policy "Users can delete own free reports"
  on public.user_reports
  for delete
  to authenticated
  using ((select auth.uid()) = user_id and is_paid = false);

-- Paid reports remain immutable (no UPDATE policy for authenticated users)
revoke update on table public.user_reports from anon, authenticated;
grant select, insert, delete on table public.user_reports to authenticated;

-- 5. Cloud Trade Watchlist (account-isolated across shared devices)
create table if not exists public.user_watchlist (
  user_id uuid not null references auth.users (id) on delete cascade,
  normalised_vrm text not null,
  formatted_vrm text not null,
  vehicle_title text not null,
  target_bid_gbp integer,
  note text,
  saved_at timestamptz not null default now(),
  primary key (user_id, normalised_vrm)
);

alter table public.user_watchlist enable row level security;

drop policy if exists "Users manage own watchlist" on public.user_watchlist;
create policy "Users manage own watchlist"
  on public.user_watchlist
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on table public.user_watchlist to authenticated;

-- 6. API usage & cost telemetry table (rate limiting + provider spend visibility)
create table if not exists public.api_usage_logs (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete set null,
  function_name text not null,
  provider text not null,
  vrm text,
  status_code integer not null default 200,
  latency_ms integer,
  est_cost_pence numeric(8, 2) not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_api_usage_logs_rate
  on public.api_usage_logs (user_id, function_name, created_at desc);

create index if not exists idx_api_usage_logs_created
  on public.api_usage_logs (created_at desc);

alter table public.api_usage_logs enable row level security;
revoke all on table public.api_usage_logs from anon, authenticated;

-- 7. Atomic RPC: Consume Paid Vehicle Credit (idempotent per user + VRM)
create or replace function public.consume_paid_vehicle_unlock(
  p_user_id uuid,
  p_vrm text,
  p_vin text default null,
  p_make text default null,
  p_year integer default null,
  p_trade_pro_monthly_cap integer default 40
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_already_unlocked boolean;
  v_now timestamptz := now();
  v_month_start timestamptz := date_trunc('month', v_now);
  v_used integer;
begin
  -- Lock profile row for atomic credit check & decrement
  select * into v_profile
  from public.profiles
  where id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('allowed', false, 'reason', 'Profile not found.');
  end if;

  -- Check if user already unlocked this exact VRM (repeat views cost 0 credits)
  select exists (
    select 1 from public.user_unlocked_vehicles
    where user_id = p_user_id and vrm = p_vrm
  ) into v_already_unlocked;

  if v_already_unlocked then
    return jsonb_build_object(
      'allowed', true,
      'alreadyUnlocked', true,
      'planTier', v_profile.plan_tier,
      'remainingCredits', v_profile.buyer_pass_credits
    );
  end if;

  -- Reject expired plans
  if v_profile.plan_expires_at is not null and v_profile.plan_expires_at < v_now then
    update public.profiles
      set plan_tier = 'free', updated_at = v_now
      where id = p_user_id;
    return jsonb_build_object('allowed', false, 'reason', 'Your subscription has expired. Please renew to unlock full reports.');
  end if;

  -- Trade Pro: enforce fair-use monthly cap to protect One Auto API unit economics
  if v_profile.plan_tier = 'trade_pro' then
    v_used := case
      when v_profile.trade_pro_period_start < v_month_start then 0
      else v_profile.trade_pro_monthly_used
    end;

    if v_used >= p_trade_pro_monthly_cap then
      return jsonb_build_object(
        'allowed', false,
        'reason', format('Trade Pro monthly fair-use limit (%s full paid reports) reached. Contact support or top up.', p_trade_pro_monthly_cap)
      );
    end if;

    update public.profiles
      set trade_pro_monthly_used = v_used + 1,
          trade_pro_period_start = v_month_start,
          updated_at = v_now
      where id = p_user_id;

    insert into public.user_unlocked_vehicles (user_id, vrm, vin, make, year_of_manufacture)
    values (p_user_id, p_vrm, p_vin, p_make, p_year)
    on conflict (user_id, vrm) do nothing;

    return jsonb_build_object(
      'allowed', true,
      'alreadyUnlocked', false,
      'planTier', 'trade_pro',
      'tradeProUsed', v_used + 1,
      'tradeProLimit', p_trade_pro_monthly_cap
    );
  end if;

  -- Buyer Pass: require >= 1 credit and decrement atomically
  if v_profile.plan_tier = 'buyer_pass' then
    if v_profile.buyer_pass_credits <= 0 then
      return jsonb_build_object(
        'allowed', false,
        'reason', 'All Buyer Pass report credits have been used. Purchase another Buyer Pass or upgrade to Trade Pro.'
      );
    end if;

    update public.profiles
      set buyer_pass_credits = buyer_pass_credits - 1,
          updated_at = v_now
      where id = p_user_id;

    insert into public.user_unlocked_vehicles (user_id, vrm, vin, make, year_of_manufacture)
    values (p_user_id, p_vrm, p_vin, p_make, p_year)
    on conflict (user_id, vrm) do nothing;

    return jsonb_build_object(
      'allowed', true,
      'alreadyUnlocked', false,
      'planTier', 'buyer_pass',
      'remainingCredits', v_profile.buyer_pass_credits - 1
    );
  end if;

  return jsonb_build_object(
    'allowed', false,
    'reason', 'Upgrade to Buyer Pass or Trade Pro to unlock full UK provenance, salvage & valuation reports.'
  );
end;
$$;

revoke all on function public.consume_paid_vehicle_unlock(uuid, text, text, text, integer, integer) from public, anon, authenticated;

-- 8. Atomic RPC: Idempotent Stripe Webhook Entitlement Processor (Fixes Finding #2)
create or replace function public.process_stripe_billing_event(
  p_event_id text,
  p_user_id uuid,
  p_stripe_customer_id text,
  p_stripe_subscription_id text,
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
  v_resolved_user_id uuid := p_user_id;
  v_now timestamptz := now();
begin
  -- Idempotency check inside the same transaction as entitlement update
  if exists (select 1 from public.billing_events where event_id = p_event_id) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  -- Fallback lookup by stripe_customer_id or stripe_subscription_id if metadata.user_id missing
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

  -- Apply entitlement mutation atomically
  if v_resolved_user_id is not null and p_plan_tier is not null then
    insert into public.profiles (
      id,
      plan_tier,
      buyer_pass_credits,
      billing_provider,
      stripe_customer_id,
      stripe_subscription_id,
      plan_expires_at,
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
      v_now
    )
    on conflict (id) do update
      set plan_tier = case
            when public.profiles.plan_tier = 'trade_pro' and excluded.plan_tier = 'buyer_pass'
              then 'trade_pro'
            else excluded.plan_tier
          end,
          buyer_pass_credits = public.profiles.buyer_pass_credits + greatest(0, p_credits_delta),
          billing_provider = 'stripe',
          stripe_customer_id = coalesce(excluded.stripe_customer_id, public.profiles.stripe_customer_id),
          stripe_subscription_id = case
            when p_event_type = 'customer.subscription.deleted' then null
            else coalesce(excluded.stripe_subscription_id, public.profiles.stripe_subscription_id)
          end,
          plan_expires_at = p_plan_expires_at,
          updated_at = v_now;
  end if;

  -- Record billing_event ONLY after profile update succeeds in the same transaction
  insert into public.billing_events (event_id, provider, user_id, event_type, plan_tier, payload)
  values (p_event_id, 'stripe', v_resolved_user_id, p_event_type, p_plan_tier, p_payload);

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'userId', v_resolved_user_id,
    'planTier', p_plan_tier
  );
end;
$$;

revoke all on function public.process_stripe_billing_event(text, uuid, text, text, text, text, integer, timestamptz, jsonb) from public, anon, authenticated;

-- 9. Sliding-Window Rate Limiter RPC (Fixes Finding #4)
create or replace function public.check_user_rate_limit(
  p_user_id uuid,
  p_function_name text,
  p_limit_per_hour integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  select count(*) into v_count
  from public.api_usage_logs
  where user_id = p_user_id
    and function_name = p_function_name
    and created_at >= now() - interval '1 hour';

  return v_count < p_limit_per_hour;
end;
$$;

revoke all on function public.check_user_rate_limit(uuid, text, integer) from public, anon, authenticated;

