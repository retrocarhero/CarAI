-- ============================================================================
-- Car AI — Complete, Self-Contained, Idempotent Database Setup
-- Run this ENTIRE script once in the Supabase SQL Editor for project:
--   wlasaanktgsnwaxesbqj (Car AI)
-- Safe to re-run at any time (uses IF NOT EXISTS / CREATE OR REPLACE).
-- ============================================================================

-- ============================================================================
-- 1. AI Buying Guides Cache
-- ============================================================================
create table if not exists public.vehicle_buying_guides (
  registration text not null,
  latest_mot_date text not null,
  top_3_checks jsonb not null default '[]'::jsonb,
  premium_full_guide jsonb not null,
  model_used text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (registration, latest_mot_date)
);

alter table public.vehicle_buying_guides enable row level security;
revoke all on table public.vehicle_buying_guides from anon, authenticated;
grant select, insert, update on table public.vehicle_buying_guides to service_role;

comment on table public.vehicle_buying_guides is
  'Server-side cache for Car AI premium AI vehicle buying guides keyed by (registration, latest_mot_date).';

-- ============================================================================
-- 2. Salvage Auction Cache (One Auto API SalvageGuide)
-- ============================================================================
create table if not exists public.vehicle_salvage_cache (
  vrm text primary key,
  salvage_found boolean not null default false,
  records jsonb not null default '[]'::jsonb,
  raw_response jsonb,
  vin text,
  make text,
  year_of_manufacture integer,
  checked_at timestamptz not null default now(),
  constraint vehicle_salvage_cache_vrm_normalized_chk
    check (vrm = upper(regexp_replace(vrm, '\s+', '', 'g')) and length(vrm) >= 2)
);

alter table public.vehicle_salvage_cache
  add column if not exists vin text,
  add column if not exists make text,
  add column if not exists year_of_manufacture integer;

alter table public.vehicle_salvage_cache enable row level security;
revoke all on table public.vehicle_salvage_cache from anon, authenticated;
grant select, insert, update on table public.vehicle_salvage_cache to service_role;

comment on table public.vehicle_salvage_cache is
  'Server-side cache for One Auto API SalvageGuide UK salvage auction history & photos, keyed by normalized uppercase VRM.';

-- ============================================================================
-- 3. Official UK Provenance & Valuation Cache (Experian + Auto Trader)
-- ============================================================================
create table if not exists public.vehicle_provenance_cache (
  vrm text primary key,
  provenance jsonb,
  valuation jsonb,
  valuation_mileage integer,
  has_critical_marker boolean not null default false,
  raw_provenance jsonb,
  raw_valuation jsonb,
  vin text,
  make text,
  year_of_manufacture integer,
  checked_at timestamptz not null default now()
);

alter table public.vehicle_provenance_cache
  add column if not exists vin text,
  add column if not exists make text,
  add column if not exists year_of_manufacture integer;

create index if not exists idx_vehicle_provenance_cache_checked_at
  on public.vehicle_provenance_cache (checked_at desc);

alter table public.vehicle_provenance_cache enable row level security;
revoke all on table public.vehicle_provenance_cache from anon, authenticated;
grant select, insert, update on table public.vehicle_provenance_cache to service_role;

-- ============================================================================
-- 4. User Profiles & Subscription Entitlements (Stripe Web + Google Play)
-- ============================================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  plan_tier text not null default 'free' check (plan_tier in ('free', 'buyer_pass', 'trade_pro')),
  buyer_pass_credits integer not null default 0 check (buyer_pass_credits >= 0),
  billing_provider text check (billing_provider in ('stripe', 'google_play', 'manual')),
  stripe_customer_id text,
  stripe_subscription_id text,
  play_purchase_token text,
  plan_expires_at timestamptz,
  trade_pro_monthly_used integer not null default 0 check (trade_pro_monthly_used >= 0),
  trade_pro_period_start timestamptz not null default date_trunc('month', now()),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists trade_pro_monthly_used integer not null default 0 check (trade_pro_monthly_used >= 0),
  add column if not exists trade_pro_period_start timestamptz not null default date_trunc('month', now());

create index if not exists idx_profiles_stripe_customer_id
  on public.profiles (stripe_customer_id)
  where stripe_customer_id is not null;

create index if not exists idx_profiles_plan_tier
  on public.profiles (plan_tier);

create unique index if not exists idx_profiles_play_purchase_token_unique
  on public.profiles (play_purchase_token)
  where play_purchase_token is not null;

alter table public.profiles enable row level security;

drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
  on public.profiles
  for select
  to authenticated
  using ((select auth.uid()) = id);

-- Block client-side mutations so users cannot self-upgrade plan_tier or credits
revoke insert, update, delete on table public.profiles from anon, authenticated;
grant select on table public.profiles to authenticated;
grant all on table public.profiles to service_role;

-- Enable Realtime updates on profiles so plan upgrades appear immediately in UI
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
exception when undefined_object then
  null;
end $$;

-- Automatically provision a free profile row whenever a new user signs up
create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, plan_tier)
  values (new.id, new.email, 'free')
  on conflict (id) do update
    set email = excluded.email,
        updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.handle_new_user_profile();

-- Backfill existing auth.users who signed up before this setup ran
insert into public.profiles (id, email, plan_tier)
select id, email, 'free'
from auth.users
on conflict (id) do nothing;

-- ============================================================================
-- 5. Billing Event Idempotency Audit Table (service_role only)
-- ============================================================================
create table if not exists public.billing_events (
  event_id text primary key,
  provider text not null check (provider in ('stripe', 'google_play')),
  user_id uuid references auth.users (id) on delete set null,
  event_type text not null,
  plan_tier text,
  payload jsonb not null,
  processed_at timestamptz not null default now()
);

alter table public.billing_events enable row level security;
revoke all on table public.billing_events from anon, authenticated;
grant all on table public.billing_events to service_role;

-- ============================================================================
-- 6. Per-VRM Unlock Ledger (Buyer Pass credits + repeat views cost 0 credits)
-- ============================================================================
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
grant all on table public.user_unlocked_vehicles to service_role;

-- ============================================================================
-- 7. Permanent, Immutable Customer Report Storage (Cloud History)
-- ============================================================================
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
grant all on table public.user_reports to service_role;

-- ============================================================================
-- 8. Cloud Trade Watchlist (Account-Isolated)
-- ============================================================================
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
grant all on table public.user_watchlist to service_role;

-- ============================================================================
-- 9. API Usage & Cost Telemetry (Rate Limiting + Spend Monitoring)
-- ============================================================================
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
grant all on table public.api_usage_logs to service_role;

-- ============================================================================
-- 10. Atomic RPC: Consume Paid Vehicle Credit (Idempotent per User + VRM)
-- ============================================================================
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
  select * into v_profile
  from public.profiles
  where id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('allowed', false, 'reason', 'Profile not found.');
  end if;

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

  if v_profile.plan_expires_at is not null and v_profile.plan_expires_at < v_now then
    update public.profiles
      set plan_tier = 'free', updated_at = v_now
      where id = p_user_id;
    return jsonb_build_object('allowed', false, 'reason', 'Your subscription has expired. Please renew to unlock full reports.');
  end if;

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
grant execute on function public.consume_paid_vehicle_unlock(uuid, text, text, text, integer, integer) to service_role;

-- ============================================================================
-- 11. Atomic RPC: Idempotent Stripe Webhook Entitlement Processor
-- ============================================================================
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
grant execute on function public.process_stripe_billing_event(text, uuid, text, text, text, text, integer, timestamptz, jsonb) to service_role;

-- ============================================================================
-- 12. Sliding-Window Rate Limiter RPC
-- ============================================================================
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
grant execute on function public.check_user_rate_limit(uuid, text, integer) to service_role;
