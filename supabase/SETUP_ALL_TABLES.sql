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

-- ============================================================================
-- Car AI — Consumer Website, Configurable Packages, Public Rate Limiting &
-- Affiliate Marketing Infrastructure (Additive, Non-Destructive, Idempotent)
-- ============================================================================

-- 1. Optional client_ip_hash on api_usage_logs for privacy-preserving public search rate limiting
alter table public.api_usage_logs
  add column if not exists client_ip_hash text;

create index if not exists idx_api_usage_logs_ip_rate
  on public.api_usage_logs (client_ip_hash, function_name, created_at desc)
  where client_ip_hash is not null;

create or replace function public.check_public_rate_limit(
  p_ip_hash text,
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
  if p_ip_hash is null or length(p_ip_hash) < 8 then
    return false;
  end if;

  select count(*) into v_count
  from public.api_usage_logs
  where client_ip_hash = p_ip_hash
    and function_name = p_function_name
    and created_at >= now() - interval '1 hour';

  return v_count < p_limit_per_hour;
end;
$$;

revoke all on function public.check_public_rate_limit(text, text, integer) from public, anon, authenticated;
grant execute on function public.check_public_rate_limit(text, text, integer) to service_role;

-- 2. Centrally Configurable Report Packages (shared by website & app)
create table if not exists public.report_packages (
  id text primary key,
  name text not null,
  tagline text not null default '',
  plan_tier text not null check (plan_tier in ('buyer_pass', 'trade_pro')),
  credits integer not null default 0 check (credits >= 0),
  monthly_cap integer,
  price_pence integer not null check (price_pence >= 0),
  currency text not null default 'GBP',
  billing_interval text not null default 'one_off' check (billing_interval in ('one_off', 'month', 'year')),
  is_active boolean not null default true,
  is_featured boolean not null default false,
  stripe_configured boolean not null default false,
  sort_order integer not null default 10,
  features jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.report_packages enable row level security;

drop policy if exists "Public can view active report packages" on public.report_packages;
create policy "Public can view active report packages"
  on public.report_packages
  for select
  to anon, authenticated
  using (is_active = true);

revoke insert, update, delete on table public.report_packages from anon, authenticated;
grant select on table public.report_packages to anon, authenticated;
grant all on table public.report_packages to service_role;

insert into public.report_packages (
  id, name, tagline, plan_tier, credits, monthly_cap, price_pence, billing_interval,
  is_active, is_featured, stripe_configured, sort_order, features
) values
  (
    'buyer_pass',
    'Buyer Pass',
    '3 full UK vehicle intelligence reports — ideal when comparing shortlisted cars.',
    'buyer_pass',
    3,
    null,
    1499,
    'one_off',
    true,
    false,
    true,
    10,
    '["Experian finance, stolen & MIAFTR write-off checks","SalvageGuide UK salvage auction history & photos","Auto Trader retail, private & trade valuation","Full AI pre-purchase guide & estimated UK repair costs","Web advert history & Gemini Vision plate matching","Downloadable multi-page PDF report"]'::jsonb
  ),
  (
    'trade_pro',
    'Trade Pro',
    'Built for frequent buyers, sourcers and independent dealers.',
    'trade_pro',
    0,
    40,
    4999,
    'month',
    true,
    true,
    true,
    20,
    '["Everything in Buyer Pass — up to 40 full reports per month","Forecourt & Auction Radar multi-vehicle ranking","On-site Viewing Co-Pilot & advert cross-check","1-tap CSV auction sheet export & cloud watchlist","Multi-plate camera scanning in the Car AI Android app","Cancel or manage anytime"]'::jsonb
  )
on conflict (id) do nothing;

-- 3. Affiliate & Partner Infrastructure
create table if not exists public.affiliates (
  code text primary key check (code = upper(code) and length(code) between 2 and 32),
  display_name text not null,
  contact_email text,
  discount_code text,
  commission_rate_bps integer not null default 1500 check (commission_rate_bps between 0 and 8000),
  status text not null default 'active' check (status in ('active', 'paused', 'disabled')),
  user_id uuid references auth.users (id) on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.affiliates enable row level security;

drop policy if exists "Affiliates can read own profile" on public.affiliates;
create policy "Affiliates can read own profile"
  on public.affiliates
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.affiliates from anon, authenticated;
grant select on table public.affiliates to authenticated;
grant all on table public.affiliates to service_role;

create table if not exists public.affiliate_clicks (
  id bigint generated always as identity primary key,
  affiliate_code text not null references public.affiliates (code) on delete cascade,
  landing_path text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  referrer text,
  created_at timestamptz not null default now()
);

create index if not exists idx_affiliate_clicks_code_created
  on public.affiliate_clicks (affiliate_code, created_at desc);

alter table public.affiliate_clicks enable row level security;
revoke all on table public.affiliate_clicks from anon, authenticated;
grant all on table public.affiliate_clicks to service_role;

-- Safe RPC to record a click only for active affiliate codes (no table read exposure)
create or replace function public.record_affiliate_click(
  p_code text,
  p_landing_path text default '/',
  p_utm_source text default null,
  p_utm_medium text default null,
  p_utm_campaign text default null,
  p_referrer text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9_-]', '', 'g'));
  v_discount text;
  v_name text;
begin
  if length(v_clean) < 2 or length(v_clean) > 32 then
    return jsonb_build_object('ok', false);
  end if;

  select display_name, discount_code into v_name, v_discount
  from public.affiliates
  where code = v_clean and status = 'active';

  if not found then
    return jsonb_build_object('ok', false);
  end if;

  insert into public.affiliate_clicks (
    affiliate_code, landing_path, utm_source, utm_medium, utm_campaign, referrer
  ) values (
    v_clean,
    left(coalesce(p_landing_path, '/'), 250),
    left(p_utm_source, 100),
    left(p_utm_medium, 100),
    left(p_utm_campaign, 100),
    left(p_referrer, 500)
  );

  return jsonb_build_object(
    'ok', true,
    'code', v_clean,
    'displayName', v_name,
    'discountCode', v_discount
  );
end;
$$;

revoke all on function public.record_affiliate_click(text, text, text, text, text, text) from public;
grant execute on function public.record_affiliate_click(text, text, text, text, text, text) to anon, authenticated, service_role;

create table if not exists public.affiliate_conversions (
  id bigint generated always as identity primary key,
  billing_event_id text unique not null references public.billing_events (event_id) on delete cascade,
  affiliate_code text not null references public.affiliates (code) on delete restrict,
  user_id uuid references auth.users (id) on delete set null,
  stripe_payment_intent_id text,
  stripe_charge_id text,
  plan_tier text not null,
  bundle_id text,
  amount_pence integer not null default 0 check (amount_pence >= 0),
  commission_pence integer not null default 0 check (commission_pence >= 0),
  currency text not null default 'gbp',
  status text not null default 'pending' check (status in ('pending', 'approved', 'paid', 'reversed_refund')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_affiliate_conversions_code_created
  on public.affiliate_conversions (affiliate_code, created_at desc);

create index if not exists idx_affiliate_conversions_pi
  on public.affiliate_conversions (stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

alter table public.affiliate_conversions enable row level security;

drop policy if exists "Affiliates can read own conversions" on public.affiliate_conversions;
create policy "Affiliates can read own conversions"
  on public.affiliate_conversions
  for select
  to authenticated
  using (
    exists (
      select 1 from public.affiliates a
      where a.code = affiliate_code and a.user_id = (select auth.uid())
    )
  );

revoke all on table public.affiliate_conversions from anon, authenticated;
grant select on table public.affiliate_conversions to authenticated;
grant all on table public.affiliate_conversions to service_role;

-- ============================================================================
-- Car AI — Trade / Dealership Lead Capture Table (Additive, Idempotent)
-- Stores enquiries from the consumer website until the dedicated trade portal
-- launches. Public may INSERT only; SELECT is restricted to service_role.
-- ============================================================================

create table if not exists public.trade_enquiries (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  email text not null check (length(trim(email)) between 5 and 200),
  company text check (company is null or length(company) <= 160),
  monthly_volume text check (monthly_volume is null or length(monthly_volume) <= 40),
  notes text check (notes is null or length(notes) <= 1000),
  source_path text check (source_path is null or length(source_path) <= 200),
  created_at timestamptz not null default now()
);

create index if not exists idx_trade_enquiries_created
  on public.trade_enquiries (created_at desc);

alter table public.trade_enquiries enable row level security;

drop policy if exists "Anyone can submit a trade enquiry" on public.trade_enquiries;
create policy "Anyone can submit a trade enquiry"
  on public.trade_enquiries
  for insert
  to anon, authenticated
  with check (length(trim(name)) >= 1 and length(trim(email)) >= 5);

revoke all on table public.trade_enquiries from anon, authenticated;
grant insert on table public.trade_enquiries to anon, authenticated;
grant all on table public.trade_enquiries to service_role;

-- ============================================================================
-- Car AI — 24-Hour Deep Web OSINT Cache (Additive, Idempotent, Service Role Only)
-- Prevents repeat Serper web/image queries and Gemini Vision OCR charges when
-- re-opening or re-checking the same registration within 24 hours.
-- ============================================================================

create table if not exists public.vehicle_osint_cache (
  vrm text primary key,
  make text,
  year_of_manufacture integer,
  payload jsonb not null,
  checked_at timestamptz not null default now()
);

create index if not exists idx_vehicle_osint_cache_checked_at
  on public.vehicle_osint_cache (checked_at desc);

alter table public.vehicle_osint_cache enable row level security;
revoke all on table public.vehicle_osint_cache from anon, authenticated;
grant all on table public.vehicle_osint_cache to service_role;

-- ============================================================================
-- Car AI — Integrated B2B Motor Trade Platform Migration
-- 100% ADDITIVE, NON-DESTRUCTIVE, IDEMPOTENT.
-- Does NOT modify or drop any existing consumer table, column, or RLS policy.
-- All provisional trade packages default to status='provisional' and
-- is_purchasable=false. Live billing defaults to OFF (live_billing_enabled=false).
-- ============================================================================

-- 1. Global Trade Pricing & Margin Settings (singleton row id = 1)
create table if not exists public.trade_pricing_settings (
  id integer primary key check (id = 1),
  min_contribution_margin_bps integer not null default 4000 check (min_contribution_margin_bps between 0 and 9500),
  default_bundle_expiry_days integer not null default 180 check (default_bundle_expiry_days between 1 and 3650),
  default_subscription_expiry_days integer not null default 30 check (default_subscription_expiry_days between 1 and 365),
  default_vat_rate_bps integer not null default 2000 check (default_vat_rate_bps between 0 and 5000),
  live_billing_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into public.trade_pricing_settings (id) values (1) on conflict (id) do nothing;

alter table public.trade_pricing_settings enable row level security;
revoke all on table public.trade_pricing_settings from anon, authenticated;
grant all on table public.trade_pricing_settings to service_role;

-- 2. Centrally Managed Report Endpoint & Service Cost Configuration
create table if not exists public.report_endpoint_costs (
  id text primary key,
  name text not null,
  provider text not null,
  category text not null check (category in ('provenance', 'valuation', 'ai_web', 'payment', 'spec', 'maintenance')),
  estimated_cost_pence integer not null default 0 check (estimated_cost_pence >= 0),
  actual_cost_pence integer check (actual_cost_pence is null or actual_cost_pence >= 0),
  cost_basis text not null default 'estimated' check (cost_basis in ('estimated', 'actual')),
  currency text not null default 'GBP',
  fx_rate_to_gbp numeric(10, 6) not null default 1.000000 check (fx_rate_to_gbp > 0),
  vat_applicable boolean not null default false,
  monthly_platform_fee_pence integer not null default 0 check (monthly_platform_fee_pence >= 0),
  included_in_current_report boolean not null default false,
  included_in_enhanced_report boolean not null default false,
  is_active boolean not null default false,
  notes text,
  updated_at timestamptz not null default now()
);

-- Current comprehensive report estimated variable cost = 295p (£2.95)
-- Future enhanced report estimated variable cost       = 596p (£5.96) pending confirmation
insert into public.report_endpoint_costs (
  id, name, provider, category, estimated_cost_pence, cost_basis,
  included_in_current_report, included_in_enhanced_report, is_active, notes
) values
  ('autocheck', 'AutoCheck (Finance, Stolen, MIAFTR, Keepers)', 'Experian / One Auto API', 'provenance', 150, 'estimated', true, true, true, 'Current comprehensive report baseline.'),
  ('salvageguide', 'SalvageGuide Auction History', 'CarGuide / One Auto API', 'provenance', 20, 'estimated', true, true, true, 'Current comprehensive report baseline.'),
  ('brego_valuation', 'Brego Vehicle Valuation', 'Brego / One Auto API', 'valuation', 45, 'estimated', true, true, true, 'Current comprehensive report baseline.'),
  ('ai_web_services', 'AI & Web Search Services', 'Gemini + Serper', 'ai_web', 30, 'estimated', true, true, true, 'Allocated AI guide, OCR & web search cost.'),
  ('payment_processing', 'Allocated Payment Processing', 'Stripe', 'payment', 50, 'estimated', true, true, true, 'Allocated per-report processing allowance.'),
  ('solifi_specs', 'Solifi Vehicle Specifications', 'Solifi / One Auto API', 'spec', 55, 'estimated', false, true, false, 'Future enhanced report — pending activation & confirmation.'),
  ('taxi_history', 'Taxi / Private Hire History', 'One Auto API', 'provenance', 35, 'estimated', false, true, false, 'Future enhanced report — pending activation & confirmation.'),
  ('recall_info', 'Manufacturer Safety Recalls', 'One Auto API', 'provenance', 20, 'estimated', false, true, false, 'Future enhanced report — pending activation & confirmation.'),
  ('desirability', 'Market Desirability & Demand', 'One Auto API', 'valuation', 40, 'estimated', false, true, false, 'Future enhanced report — pending activation & confirmation.'),
  ('historical_listings', 'Historical Classified Listings', 'One Auto API', 'provenance', 55, 'estimated', false, true, false, 'Future enhanced report — pending activation & confirmation.'),
  ('service_schedules', 'OEM Service Schedules', 'One Auto API', 'maintenance', 36, 'estimated', false, true, false, 'Future enhanced report — pending activation & confirmation.'),
  ('maintenance_forecasts', 'Maintenance Cost Forecasts', 'One Auto API', 'maintenance', 40, 'estimated', false, true, false, 'Future enhanced report — pending activation & confirmation.'),
  ('fuel_costs', 'Running & Fuel Cost Data', 'One Auto API', 'maintenance', 20, 'estimated', false, true, false, 'Future enhanced report — pending activation & confirmation.')
on conflict (id) do nothing;

alter table public.report_endpoint_costs enable row level security;
revoke all on table public.report_endpoint_costs from anon, authenticated;
grant all on table public.report_endpoint_costs to service_role;

-- 3. Centrally Configurable B2B Trade Packages (Provisional until founder-approved)
create table if not exists public.trade_packages (
  id text primary key,
  name text not null,
  description text not null default '',
  package_type text not null check (package_type in ('payg_bundle', 'subscription', 'enterprise')),
  report_tier text not null default 'current_comprehensive' check (report_tier in ('current_comprehensive', 'enhanced_future')),
  credits integer not null check (credits >= 0),
  price_ex_vat_pence integer not null check (price_ex_vat_pence >= 0),
  currency text not null default 'GBP',
  billing_interval text not null check (billing_interval in ('one_off', 'month', 'custom')),
  credit_expiry_days integer not null default 180 check (credit_expiry_days between 1 and 3650),
  stripe_price_id text,
  status text not null default 'provisional' check (status in ('provisional', 'approved', 'archived')),
  is_visible_public boolean not null default true,
  is_purchasable boolean not null default false,
  founder_approved_at timestamptz,
  founder_approved_by uuid references auth.users (id) on delete set null,
  sort_order integer not null default 10,
  updated_at timestamptz not null default now()
);

-- Seed provisional prices ex VAT (NOT purchasable until founder explicitly approves & attaches Stripe Price IDs)
insert into public.trade_packages (
  id, name, description, package_type, report_tier, credits, price_ex_vat_pence,
  billing_interval, credit_expiry_days, status, is_visible_public, is_purchasable, sort_order
) values
  ('trade_payg_10', '10 Report Bundle', 'Pay-as-you-go pack for occasional trade buying. Credits valid 6 months.', 'payg_bundle', 'current_comprehensive', 10, 8490, 'one_off', 180, 'provisional', true, false, 10),
  ('trade_payg_30', '30 Report Bundle', 'Flexible volume pack for independent dealers and sourcers. Credits valid 6 months.', 'payg_bundle', 'current_comprehensive', 30, 22470, 'one_off', 180, 'provisional', true, false, 20),
  ('trade_payg_100', '100 Report Bundle', 'High-volume pay-as-you-go bundle. Credits valid 6 months.', 'payg_bundle', 'current_comprehensive', 100, 69900, 'one_off', 180, 'provisional', true, false, 30),
  ('trade_sub_10', 'Trade Monthly 10', '10 comprehensive reports every month. Monthly credits valid 30 days.', 'subscription', 'current_comprehensive', 10, 7490, 'month', 30, 'provisional', true, false, 40),
  ('trade_sub_30', 'Trade Monthly 30', '30 comprehensive reports every month. Monthly credits valid 30 days.', 'subscription', 'current_comprehensive', 30, 20970, 'month', 30, 'provisional', true, false, 50)
on conflict (id) do nothing;

alter table public.trade_packages enable row level security;

drop policy if exists "Public can view non-archived visible trade packages" on public.trade_packages;
create policy "Public can view non-archived visible trade packages"
  on public.trade_packages
  for select
  to anon, authenticated
  using (is_visible_public = true and status <> 'archived');

revoke insert, update, delete on table public.trade_packages from anon, authenticated;
grant select on table public.trade_packages to anon, authenticated;
grant all on table public.trade_packages to service_role;

-- 4. Optional Verified UK Dealer Reference Directory (populated separately when authorised)
create table if not exists public.verified_uk_dealers_directory (
  id bigint generated always as identity primary key,
  company_number text,
  business_name text not null,
  postcode text,
  website_domain text,
  phone text,
  source text,
  created_at timestamptz not null default now()
);

create index if not exists idx_verified_uk_dealers_company_num
  on public.verified_uk_dealers_directory (upper(company_number))
  where company_number is not null;

create index if not exists idx_verified_uk_dealers_domain
  on public.verified_uk_dealers_directory (lower(website_domain))
  where website_domain is not null;

alter table public.verified_uk_dealers_directory enable row level security;
revoke all on table public.verified_uk_dealers_directory from anon, authenticated;
grant all on table public.verified_uk_dealers_directory to service_role;

-- 5. Dealer Organisations
create table if not exists public.dealer_organisations (
  id uuid primary key default gen_random_uuid(),
  legal_name text not null,
  trading_name text,
  business_structure text not null check (business_structure in ('limited_company', 'llp', 'partnership', 'sole_trader', 'other')),
  company_number text,
  normalised_company_number text,
  vat_number text,
  trading_address text not null,
  website_url text,
  website_domain text,
  business_email text not null,
  business_phone text not null,
  stock_listing_url text,
  supporting_evidence_notes text,
  applicant_name text not null,
  applicant_role text not null,
  applicant_user_id uuid not null references auth.users (id) on delete cascade,
  applicant_email_verified boolean not null default false,
  applicant_authority_confirmed boolean not null default false,
  verification_status text not null default 'pending_review' check (
    verification_status in ('unverified', 'pending_review', 'further_info_required', 'approved', 'rejected', 'suspended')
  ),
  status_reason text,
  companies_house_data jsonb,
  companies_house_checked_at timestamptz,
  directory_match_data jsonb,
  duplicate_flags jsonb not null default '[]'::jsonb,
  stripe_customer_id text,
  stripe_subscription_id text,
  stripe_subscription_status text,
  active_package_id text references public.trade_packages (id) on delete set null,
  current_period_end timestamptz,
  enterprise_custom_pricing jsonb,
  licensing_flags jsonb not null default '{"download_enabled":false,"share_enabled":false,"ai_followup_enabled":false,"reuse_enabled":false}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_dealer_orgs_status
  on public.dealer_organisations (verification_status, created_at desc);

create index if not exists idx_dealer_orgs_company_num
  on public.dealer_organisations (normalised_company_number)
  where normalised_company_number is not null;

create index if not exists idx_dealer_orgs_email
  on public.dealer_organisations (lower(business_email));

alter table public.dealer_organisations enable row level security;

-- 6. Dealer Organisation Memberships (multi-employee role-based access)
create table if not exists public.dealer_memberships (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.dealer_organisations (id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade,
  invited_email text,
  role text not null check (role in ('owner', 'manager', 'buyer', 'viewer')),
  status text not null default 'active' check (status in ('active', 'invited', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_dealer_memberships_org_user
  on public.dealer_memberships (organisation_id, user_id)
  where user_id is not null;

create index if not exists idx_dealer_memberships_user
  on public.dealer_memberships (user_id, status);

alter table public.dealer_memberships enable row level security;

drop policy if exists "Members can view own dealer organisation" on public.dealer_organisations;
create policy "Members can view own dealer organisation"
  on public.dealer_organisations
  for select
  to authenticated
  using (
    applicant_user_id = (select auth.uid())
    or exists (
      select 1 from public.dealer_memberships m
      where m.organisation_id = id
        and m.user_id = (select auth.uid())
        and m.status = 'active'
    )
  );

drop policy if exists "Users can view own dealer memberships" on public.dealer_memberships;
create policy "Users can view own dealer memberships"
  on public.dealer_memberships
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- Strictly block client-side mutations (all approval & membership changes go through Edge Functions)
revoke insert, update, delete on table public.dealer_organisations from anon, authenticated;
grant select on table public.dealer_organisations to authenticated;
grant all on table public.dealer_organisations to service_role;

revoke insert, update, delete on table public.dealer_memberships from anon, authenticated;
grant select on table public.dealer_memberships to authenticated;
grant all on table public.dealer_memberships to service_role;

-- 7. Immutable Dealer Approval & Admin Audit Log
create table if not exists public.dealer_approval_audit_logs (
  id bigint generated always as identity primary key,
  organisation_id uuid references public.dealer_organisations (id) on delete set null,
  actor_user_id uuid references auth.users (id) on delete set null,
  actor_email text,
  action text not null,
  previous_status text,
  new_status text,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_dealer_audit_org_created
  on public.dealer_approval_audit_logs (organisation_id, created_at desc);

alter table public.dealer_approval_audit_logs enable row level security;
revoke all on table public.dealer_approval_audit_logs from anon, authenticated;
grant all on table public.dealer_approval_audit_logs to service_role;

-- 8. Expiry-Aware Dealer Credit Batches & Immutable Credit Transaction Ledger
create table if not exists public.dealer_credit_batches (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.dealer_organisations (id) on delete cascade,
  source_type text not null check (source_type in ('payg_purchase', 'subscription_renewal', 'manual_adjustment')),
  package_id text references public.trade_packages (id) on delete set null,
  billing_event_id text unique,
  credits_granted integer not null check (credits_granted > 0),
  credits_remaining integer not null check (credits_remaining >= 0 and credits_remaining <= credits_granted),
  unit_revenue_ex_vat_pence integer not null default 0 check (unit_revenue_ex_vat_pence >= 0),
  unit_estimated_cost_pence integer not null default 295 check (unit_estimated_cost_pence >= 0),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_dealer_credit_batches_fifo
  on public.dealer_credit_batches (organisation_id, expires_at asc)
  where credits_remaining > 0;

alter table public.dealer_credit_batches enable row level security;
revoke all on table public.dealer_credit_batches from anon, authenticated;
grant all on table public.dealer_credit_batches to service_role;

create table if not exists public.dealer_credit_ledger (
  id bigint generated always as identity primary key,
  organisation_id uuid not null references public.dealer_organisations (id) on delete cascade,
  batch_id uuid references public.dealer_credit_batches (id) on delete set null,
  actor_user_id uuid references auth.users (id) on delete set null,
  entry_type text not null check (
    entry_type in (
      'purchase_grant',
      'subscription_grant',
      'reserve',
      'commit',
      'refund_release',
      'expiry',
      'manual_adjustment',
      'charge_refund_clawback'
    )
  ),
  delta_credits integer not null,
  balance_after integer not null check (balance_after >= 0),
  vrm text,
  report_id uuid,
  reference_id text unique,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_dealer_credit_ledger_org_created
  on public.dealer_credit_ledger (organisation_id, created_at desc);

alter table public.dealer_credit_ledger enable row level security;
revoke all on table public.dealer_credit_ledger from anon, authenticated;
grant all on table public.dealer_credit_ledger to service_role;

-- 9. Dealer Reports & Unit Economics
create table if not exists public.dealer_reports (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.dealer_organisations (id) on delete cascade,
  created_by_user_id uuid references auth.users (id) on delete set null,
  vrm text not null,
  normalised_vrm text not null,
  make text,
  model text,
  year_of_manufacture integer,
  package_id text references public.trade_packages (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'completed', 'partial', 'failed')),
  credit_reservation_id bigint references public.dealer_credit_ledger (id) on delete set null,
  revenue_ex_vat_pence integer not null default 0,
  estimated_cost_pence integer not null default 0,
  actual_cost_pence integer,
  provider_errors jsonb not null default '[]'::jsonb,
  report_snapshot jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists idx_dealer_reports_org_created
  on public.dealer_reports (organisation_id, created_at desc);

create index if not exists idx_dealer_reports_org_vrm
  on public.dealer_reports (organisation_id, normalised_vrm);

alter table public.dealer_reports enable row level security;

drop policy if exists "Active org members can read dealer reports" on public.dealer_reports;
create policy "Active org members can read dealer reports"
  on public.dealer_reports
  for select
  to authenticated
  using (
    exists (
      select 1 from public.dealer_memberships m
      join public.dealer_organisations o on o.id = m.organisation_id
      where m.organisation_id = dealer_reports.organisation_id
        and m.user_id = (select auth.uid())
        and m.status = 'active'
        and o.verification_status = 'approved'
    )
  );

revoke insert, update, delete on table public.dealer_reports from anon, authenticated;
grant select on table public.dealer_reports to authenticated;
grant all on table public.dealer_reports to service_role;

-- 10. Dealer Billing & Invoices
create table if not exists public.dealer_invoices (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.dealer_organisations (id) on delete cascade,
  billing_event_id text unique not null,
  stripe_invoice_id text,
  stripe_payment_intent_id text,
  hosted_invoice_url text,
  invoice_pdf_url text,
  package_id text references public.trade_packages (id) on delete set null,
  description text not null,
  amount_ex_vat_pence integer not null default 0,
  vat_pence integer not null default 0,
  amount_total_pence integer not null default 0,
  currency text not null default 'gbp',
  credits_granted integer not null default 0,
  status text not null default 'paid' check (status in ('paid', 'refunded', 'void')),
  created_at timestamptz not null default now()
);

create index if not exists idx_dealer_invoices_org_created
  on public.dealer_invoices (organisation_id, created_at desc);

alter table public.dealer_invoices enable row level security;
revoke all on table public.dealer_invoices from anon, authenticated;
grant all on table public.dealer_invoices to service_role;

-- 11. Atomic Credit Ledger RPCs (service_role only)

create or replace function public.grant_dealer_credits(
  p_organisation_id uuid,
  p_source_type text,
  p_package_id text,
  p_billing_event_id text,
  p_credits integer,
  p_unit_revenue_ex_vat_pence integer,
  p_unit_estimated_cost_pence integer,
  p_expiry_days integer,
  p_actor_user_id uuid default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch_id uuid;
  v_balance integer;
  v_entry_type text;
  v_expires_at timestamptz := now() + make_interval(days => greatest(1, p_expiry_days));
begin
  if p_credits <= 0 then
    return jsonb_build_object('ok', false, 'error', 'Credits must be positive.');
  end if;

  if p_billing_event_id is not null and exists (
    select 1 from public.dealer_credit_batches where billing_event_id = p_billing_event_id
  ) then
    select coalesce(sum(credits_remaining), 0)::integer into v_balance
    from public.dealer_credit_batches
    where organisation_id = p_organisation_id and expires_at > now();
    return jsonb_build_object('ok', true, 'duplicate', true, 'balanceAfter', v_balance);
  end if;

  perform 1 from public.dealer_organisations where id = p_organisation_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Organisation not found.');
  end if;

  insert into public.dealer_credit_batches (
    organisation_id, source_type, package_id, billing_event_id,
    credits_granted, credits_remaining, unit_revenue_ex_vat_pence,
    unit_estimated_cost_pence, expires_at
  ) values (
    p_organisation_id, p_source_type, p_package_id, p_billing_event_id,
    p_credits, p_credits, greatest(0, p_unit_revenue_ex_vat_pence),
    greatest(0, p_unit_estimated_cost_pence), v_expires_at
  ) returning id into v_batch_id;

  select coalesce(sum(credits_remaining), 0)::integer into v_balance
  from public.dealer_credit_batches
  where organisation_id = p_organisation_id and expires_at > now();

  v_entry_type := case p_source_type
    when 'subscription_renewal' then 'subscription_grant'
    when 'manual_adjustment' then 'manual_adjustment'
    else 'purchase_grant'
  end;

  insert into public.dealer_credit_ledger (
    organisation_id, batch_id, actor_user_id, entry_type,
    delta_credits, balance_after, reference_id, note
  ) values (
    p_organisation_id, v_batch_id, p_actor_user_id, v_entry_type,
    p_credits, v_balance,
    case when p_billing_event_id is not null then 'grant:' || p_billing_event_id else null end,
    coalesce(p_note, format('Granted %s credits (expires %s)', p_credits, to_char(v_expires_at, 'YYYY-MM-DD')))
  );

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'batchId', v_batch_id,
    'balanceAfter', v_balance,
    'expiresAt', v_expires_at
  );
end;
$$;

revoke all on function public.grant_dealer_credits(uuid, text, text, text, integer, integer, integer, integer, uuid, text) from public, anon, authenticated;
grant execute on function public.grant_dealer_credits(uuid, text, text, text, integer, integer, integer, integer, uuid, text) to service_role;

create or replace function public.reserve_dealer_credit(
  p_organisation_id uuid,
  p_actor_user_id uuid,
  p_vrm text,
  p_request_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.dealer_credit_ledger%rowtype;
  v_batch public.dealer_credit_batches%rowtype;
  v_balance integer;
  v_ledger_id bigint;
  v_ref text := case when p_request_id is not null and length(trim(p_request_id)) > 0
    then 'reserve:' || trim(p_request_id) else null end;
begin
  if v_ref is not null then
    select * into v_existing from public.dealer_credit_ledger where reference_id = v_ref;
    if found then
      return jsonb_build_object(
        'ok', true,
        'duplicate', true,
        'reservationId', v_existing.id,
        'batchId', v_existing.batch_id,
        'balanceAfter', v_existing.balance_after
      );
    end if;
  end if;

  -- Lock org row to serialise concurrent report reservations
  perform 1 from public.dealer_organisations
  where id = p_organisation_id and verification_status = 'approved'
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Dealer account is not approved.');
  end if;

  -- FIFO: consume earliest-expiring active credit batch first
  select * into v_batch
  from public.dealer_credit_batches
  where organisation_id = p_organisation_id
    and credits_remaining > 0
    and expires_at > now()
  order by expires_at asc, created_at asc
  limit 1
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Insufficient active report credits.');
  end if;

  update public.dealer_credit_batches
    set credits_remaining = credits_remaining - 1
    where id = v_batch.id;

  select coalesce(sum(credits_remaining), 0)::integer into v_balance
  from public.dealer_credit_batches
  where organisation_id = p_organisation_id and expires_at > now();

  insert into public.dealer_credit_ledger (
    organisation_id, batch_id, actor_user_id, entry_type,
    delta_credits, balance_after, vrm, reference_id, note
  ) values (
    p_organisation_id, v_batch.id, p_actor_user_id, 'reserve',
    -1, v_balance, p_vrm, v_ref, format('Reserved 1 credit for %s', p_vrm)
  ) returning id into v_ledger_id;

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'reservationId', v_ledger_id,
    'batchId', v_batch.id,
    'packageId', v_batch.package_id,
    'unitRevenueExVatPence', v_batch.unit_revenue_ex_vat_pence,
    'unitEstimatedCostPence', v_batch.unit_estimated_cost_pence,
    'balanceAfter', v_balance
  );
end;
$$;

revoke all on function public.reserve_dealer_credit(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.reserve_dealer_credit(uuid, uuid, text, text) to service_role;

create or replace function public.release_dealer_credit_reservation(
  p_reservation_id bigint,
  p_reason text default 'Report generation failed'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.dealer_credit_ledger%rowtype;
  v_balance integer;
  v_ref text := 'release:' || p_reservation_id::text;
begin
  if exists (select 1 from public.dealer_credit_ledger where reference_id = v_ref) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  select * into v_res
  from public.dealer_credit_ledger
  where id = p_reservation_id and entry_type = 'reserve';
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Reservation not found.');
  end if;

  perform 1 from public.dealer_organisations where id = v_res.organisation_id for update;

  if v_res.batch_id is not null then
    update public.dealer_credit_batches
      set credits_remaining = least(credits_granted, credits_remaining + 1)
      where id = v_res.batch_id;
  end if;

  select coalesce(sum(credits_remaining), 0)::integer into v_balance
  from public.dealer_credit_batches
  where organisation_id = v_res.organisation_id and expires_at > now();

  insert into public.dealer_credit_ledger (
    organisation_id, batch_id, actor_user_id, entry_type,
    delta_credits, balance_after, vrm, reference_id, note
  ) values (
    v_res.organisation_id, v_res.batch_id, v_res.actor_user_id, 'refund_release',
    1, v_balance, v_res.vrm, v_ref, coalesce(p_reason, 'Credit refunded after failed report')
  );

  return jsonb_build_object('ok', true, 'duplicate', false, 'balanceAfter', v_balance);
end;
$$;

revoke all on function public.release_dealer_credit_reservation(bigint, text) from public, anon, authenticated;
grant execute on function public.release_dealer_credit_reservation(bigint, text) to service_role;

create or replace function public.commit_dealer_credit_reservation(
  p_reservation_id bigint,
  p_report_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.dealer_credit_ledger%rowtype;
  v_balance integer;
  v_ref text := 'commit:' || p_reservation_id::text;
begin
  if exists (select 1 from public.dealer_credit_ledger where reference_id = v_ref) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  select * into v_res
  from public.dealer_credit_ledger
  where id = p_reservation_id and entry_type = 'reserve';
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Reservation not found.');
  end if;

  select coalesce(sum(credits_remaining), 0)::integer into v_balance
  from public.dealer_credit_batches
  where organisation_id = v_res.organisation_id and expires_at > now();

  insert into public.dealer_credit_ledger (
    organisation_id, batch_id, actor_user_id, entry_type,
    delta_credits, balance_after, vrm, report_id, reference_id, note
  ) values (
    v_res.organisation_id, v_res.batch_id, v_res.actor_user_id, 'commit',
    0, v_balance, v_res.vrm, p_report_id, v_ref, format('Committed credit for %s report', v_res.vrm)
  );

  return jsonb_build_object('ok', true, 'duplicate', false, 'balanceAfter', v_balance);
end;
$$;

revoke all on function public.commit_dealer_credit_reservation(bigint, uuid) from public, anon, authenticated;
grant execute on function public.commit_dealer_credit_reservation(bigint, uuid) to service_role;

-- ============================================================================
-- Car AI — Attach Founder-Approved Stripe Price IDs to B2B Trade Packages
-- Idempotent, additive update. Run AFTER 20261218000000_b2b_trade_platform.sql.
-- NOTE: stripe_price_id values are public Stripe identifiers (not secrets).
-- Access remains strictly restricted to manually APPROVED dealer organisations.
-- ============================================================================

update public.trade_packages
set stripe_price_id = 'price_1Uo3hHB91G9T2wg8cgcEZydK',
    status = 'approved',
    is_purchasable = true,
    founder_approved_at = coalesce(founder_approved_at, now()),
    updated_at = now()
where id = 'trade_payg_10';

update public.trade_packages
set stripe_price_id = 'price_1Uo3hIB91G9T2wg8FrS5fLbN',
    status = 'approved',
    is_purchasable = true,
    founder_approved_at = coalesce(founder_approved_at, now()),
    updated_at = now()
where id = 'trade_payg_30';

update public.trade_packages
set stripe_price_id = 'price_1Uo3hJB91G9T2wg8aOPTTxOv',
    status = 'approved',
    is_purchasable = true,
    founder_approved_at = coalesce(founder_approved_at, now()),
    updated_at = now()
where id = 'trade_payg_100';

update public.trade_packages
set stripe_price_id = 'price_1Uo3hKB91G9T2wg8fGUjK4zn',
    status = 'approved',
    is_purchasable = true,
    founder_approved_at = coalesce(founder_approved_at, now()),
    updated_at = now()
where id = 'trade_sub_10';

update public.trade_packages
set stripe_price_id = 'price_1Uo3hLB91G9T2wg8VbkwEZdH',
    status = 'approved',
    is_purchasable = true,
    founder_approved_at = coalesce(founder_approved_at, now()),
    updated_at = now()
where id = 'trade_sub_30';

-- Enable live B2B billing once you have also set TRADE_LIVE_BILLING_ENABLED=true
-- in supabase/.env and pushed secrets (uncomment when ready to accept live card payments):
-- update public.trade_pricing_settings set live_billing_enabled = true, updated_at = now() where id = 1;

-- ============================================================================
-- Car AI — Reusable External Partner Integration API Foundation (DealShield & future partners)
-- 100% ADDITIVE, NON-DESTRUCTIVE, IDEMPOTENT.
-- Preserves all existing consumer, trade, website, and mobile tables/RLS untouched.
-- Does NOT activate live billing or alter any existing prices.
-- ============================================================================

-- 1. Authorised External Software Partners (e.g. DealShield, future DMS / inspection platforms)
create table if not exists public.integration_partner_clients (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  name text not null,
  status text not null default 'active' check (status in ('active', 'suspended', 'revoked')),
  api_key_prefix text not null,
  api_key_hash text unique not null,
  allowed_scopes text[] not null default array[
    'dealers:connect',
    'catalog:read',
    'vehicles:identify',
    'reports:read',
    'reports:generate',
    'billing:checkout'
  ],
  allowed_redirect_origins text[] not null default '{}',
  sandbox_redirect_origins text[] not null default '{}',
  webhook_url text,
  webhook_secret_hash text,
  rate_limit_per_hour integer not null default 600 check (rate_limit_per_hour between 10 and 100000),
  contact_email text,
  notes text,
  last_used_at timestamptz,
  created_by_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_integ_partners_status
  on public.integration_partner_clients (status);

alter table public.integration_partner_clients
  add column if not exists sandbox_redirect_origins text[] not null default '{}';

alter table public.integration_partner_clients enable row level security;
revoke all on table public.integration_partner_clients from anon, authenticated;
grant all on table public.integration_partner_clients to service_role;

-- 2. Single-Use, Short-Lived Dealership Connect Tokens (dealer-consented linking)
create table if not exists public.integration_connect_tokens (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.dealer_organisations (id) on delete cascade,
  partner_slug text,
  token_prefix text not null,
  token_hash text unique not null,
  created_by_user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by_partner_id uuid references public.integration_partner_clients (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_integ_connect_tokens_org_active
  on public.integration_connect_tokens (organisation_id, expires_at desc)
  where used_at is null;

alter table public.integration_connect_tokens enable row level security;
revoke all on table public.integration_connect_tokens from anon, authenticated;
grant all on table public.integration_connect_tokens to service_role;

-- 3. Dealership-to-Partner Connection Links (strict dealership-level isolation)
create table if not exists public.integration_dealer_links (
  id uuid primary key default gen_random_uuid(),
  partner_client_id uuid not null references public.integration_partner_clients (id) on delete cascade,
  organisation_id uuid not null references public.dealer_organisations (id) on delete cascade,
  external_dealer_id text not null,
  external_dealer_name text,
  status text not null default 'active' check (status in ('active', 'suspended', 'revoked')),
  granted_scopes text[] not null default array[
    'catalog:read',
    'vehicles:identify',
    'reports:read',
    'reports:generate',
    'billing:checkout'
  ],
  connected_by_user_id uuid references auth.users (id) on delete set null,
  connected_via text not null default 'connect_token' check (connected_via in ('connect_token', 'admin_link')),
  revoked_at timestamptz,
  revoked_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_integ_links_partner_ext_active
  on public.integration_dealer_links (partner_client_id, external_dealer_id)
  where status = 'active';

create unique index if not exists idx_integ_links_partner_org_active
  on public.integration_dealer_links (partner_client_id, organisation_id)
  where status = 'active';

create index if not exists idx_integ_links_org
  on public.integration_dealer_links (organisation_id, status);

alter table public.integration_dealer_links enable row level security;
revoke all on table public.integration_dealer_links from anon, authenticated;
grant all on table public.integration_dealer_links to service_role;

-- 4. External Vehicle Record <-> Car AI Report Associations & Idempotency Guard
create table if not exists public.integration_report_associations (
  id uuid primary key default gen_random_uuid(),
  partner_client_id uuid not null references public.integration_partner_clients (id) on delete cascade,
  organisation_id uuid not null references public.dealer_organisations (id) on delete cascade,
  report_id uuid not null references public.dealer_reports (id) on delete cascade,
  external_dealer_id text not null,
  external_vehicle_id text not null,
  external_record_type text not null default 'vehicle',
  external_reference text,
  idempotency_key text,
  external_actor_id text,
  external_actor_email text,
  external_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_integ_report_assoc_idem
  on public.integration_report_associations (partner_client_id, organisation_id, idempotency_key)
  where idempotency_key is not null;

create unique index if not exists idx_integ_report_assoc_unique
  on public.integration_report_associations (partner_client_id, organisation_id, report_id, external_vehicle_id, external_record_type);

create index if not exists idx_integ_report_assoc_ext_vehicle
  on public.integration_report_associations (partner_client_id, organisation_id, external_vehicle_id, created_at desc);

create index if not exists idx_integ_report_assoc_report
  on public.integration_report_associations (report_id);

alter table public.integration_report_associations enable row level security;
revoke all on table public.integration_report_associations from anon, authenticated;
grant all on table public.integration_report_associations to service_role;

-- 5. Immutable Partner API Audit Log (powers operational telemetry & rate limiting)
create table if not exists public.integration_audit_logs (
  id bigint generated always as identity primary key,
  partner_client_id uuid references public.integration_partner_clients (id) on delete set null,
  organisation_id uuid references public.dealer_organisations (id) on delete set null,
  external_dealer_id text,
  external_actor_id text,
  external_actor_email text,
  action text not null,
  vrm text,
  report_id uuid,
  idempotency_key text,
  status_code integer not null,
  latency_ms integer not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_integ_audit_partner_created
  on public.integration_audit_logs (partner_client_id, created_at desc);

create index if not exists idx_integ_audit_org_created
  on public.integration_audit_logs (organisation_id, created_at desc)
  where organisation_id is not null;

alter table public.integration_audit_logs enable row level security;
revoke all on table public.integration_audit_logs from anon, authenticated;
grant all on table public.integration_audit_logs to service_role;

-- 6. Atomic Partner Rate-Limit Check RPC (service_role only)
create or replace function public.check_partner_rate_limit(
  p_partner_client_id uuid,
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
  select count(*)::integer into v_count
  from public.integration_audit_logs
  where partner_client_id = p_partner_client_id
    and created_at >= now() - interval '1 hour';
  return v_count < greatest(1, p_limit_per_hour);
end;
$$;

revoke all on function public.check_partner_rate_limit(uuid, integer) from public, anon, authenticated;
grant execute on function public.check_partner_rate_limit(uuid, integer) to service_role;

-- 7. Atomic Single-Use Connect Token Redemption RPC (service_role only)
create or replace function public.consume_integration_connect_token(
  p_token_hash text,
  p_partner_client_id uuid,
  p_partner_slug text,
  p_external_dealer_id text,
  p_external_dealer_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tok public.integration_connect_tokens%rowtype;
  v_org public.dealer_organisations%rowtype;
  v_link public.integration_dealer_links%rowtype;
begin
  select * into v_tok
  from public.integration_connect_tokens
  where token_hash = p_token_hash
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Connect token not found.');
  end if;

  if v_tok.used_at is not null then
    return jsonb_build_object('ok', false, 'error', 'Connect token has already been used.');
  end if;

  if v_tok.expires_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'Connect token has expired. Generate a fresh connect token in Car AI.');
  end if;

  if v_tok.partner_slug is not null and lower(v_tok.partner_slug) <> lower(p_partner_slug) then
    return jsonb_build_object('ok', false, 'error', 'Connect token is restricted to a different integration partner.');
  end if;

  select * into v_org
  from public.dealer_organisations
  where id = v_tok.organisation_id
  for update;

  if not found or v_org.verification_status <> 'approved' then
    return jsonb_build_object('ok', false, 'error', 'Dealership account is not currently approved in Car AI.');
  end if;

  -- Reject if external_dealer_id is already actively linked to a DIFFERENT Car AI org
  if exists (
    select 1 from public.integration_dealer_links
    where partner_client_id = p_partner_client_id
      and external_dealer_id = p_external_dealer_id
      and organisation_id <> v_org.id
      and status = 'active'
  ) then
    return jsonb_build_object('ok', false, 'error', 'This external dealer ID is already linked to another Car AI dealership.');
  end if;

  update public.integration_connect_tokens
    set used_at = now(),
        used_by_partner_id = p_partner_client_id
    where id = v_tok.id;

  -- If this partner + org already had an active link, update its external dealer ID; else insert
  select * into v_link
  from public.integration_dealer_links
  where partner_client_id = p_partner_client_id
    and organisation_id = v_org.id
    and status = 'active'
  limit 1;

  if found then
    update public.integration_dealer_links
      set external_dealer_id = p_external_dealer_id,
          external_dealer_name = coalesce(p_external_dealer_name, external_dealer_name),
          updated_at = now()
      where id = v_link.id
      returning * into v_link;
  else
    insert into public.integration_dealer_links (
      partner_client_id,
      organisation_id,
      external_dealer_id,
      external_dealer_name,
      status,
      connected_by_user_id,
      connected_via
    ) values (
      p_partner_client_id,
      v_org.id,
      p_external_dealer_id,
      p_external_dealer_name,
      'active',
      v_tok.created_by_user_id,
      'connect_token'
    ) returning * into v_link;
  end if;

  return jsonb_build_object(
    'ok', true,
    'linkId', v_link.id,
    'organisationId', v_org.id,
    'legalName', v_org.legal_name,
    'tradingName', v_org.trading_name,
    'verificationStatus', v_org.verification_status,
    'externalDealerId', v_link.external_dealer_id,
    'grantedScopes', v_link.granted_scopes
  );
end;
$$;

revoke all on function public.consume_integration_connect_token(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.consume_integration_connect_token(text, uuid, text, text, text) to service_role;
