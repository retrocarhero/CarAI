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
