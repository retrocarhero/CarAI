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
