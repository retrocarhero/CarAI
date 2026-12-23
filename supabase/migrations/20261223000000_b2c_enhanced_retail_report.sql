-- ============================================================================
-- Car AI — B2C Enhanced Retail Report Infrastructure
-- Strictly additive, non-destructive, idempotent.
-- Exclusively for B2C retail vehicle reports — leaves all B2B trade tables,
-- trade pricing, dealer credits, trade subscriptions, partner API & existing
-- customer user_reports untouched and 100% backward-compatible.
-- ============================================================================

-- 1. Supplier-permitted short/medium TTL cache for enhanced B2C retail streams
--    (Short dedup window for time-sensitive checks; technical/equipment/schedule
--    streams keyed by Solifi ids_code can be safely cached longer to cut cost.)
create table if not exists public.retail_enhanced_cache (
  vrm text primary key,
  vin text,
  make text,
  year_of_manufacture integer,
  is_electric_vehicle boolean not null default false,
  solifi_ids_code text,
  enhanced_payload jsonb not null default '{}'::jsonb,
  stream_statuses jsonb not null default '{}'::jsonb,
  checked_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_retail_enhanced_cache_ids_code
  on public.retail_enhanced_cache (solifi_ids_code)
  where solifi_ids_code is not null;

alter table public.retail_enhanced_cache enable row level security;
revoke all on table public.retail_enhanced_cache from anon, authenticated;
grant all on table public.retail_enhanced_cache to service_role;

-- 2. Solifi derivative-level technical/equipment/schedule cache keyed by ids_code
--    Prevents repeating static vehicle specification calls across vehicles of the
--    same exact derivative (subject to One Auto / Solifi licensing terms).
create table if not exists public.solifi_derivative_cache (
  ids_code text primary key,
  technical_data jsonb,
  standard_equipment jsonb,
  service_schedule jsonb,
  updated_at timestamptz not null default now()
);

alter table public.solifi_derivative_cache enable row level security;
revoke all on table public.solifi_derivative_cache from anon, authenticated;
grant all on table public.solifi_derivative_cache to service_role;

-- 3. Asynchronous Manufacturer Digital Service History Jobs
--    Supports One Auto API /ezyvin/servicehistoryfromvrm/ webhook callback & polling
--    so customers never trigger duplicate £2.10-£2.50 requests while pending.
create table if not exists public.retail_service_history_jobs (
  id uuid primary key default gen_random_uuid(),
  job_token text unique not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  vrm text not null,
  vin text,
  status text not null default 'pending'
    check (status in ('pending', 'completed', 'unavailable', 'failed')),
  supplier_endpoint text not null default '/ezyvin/servicehistoryfromvrm/',
  callback_received_at timestamptz,
  service_events jsonb not null default '[]'::jsonb,
  raw_payload jsonb,
  error_message text,
  chargeable boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_retail_service_history_jobs_user_vrm
  on public.retail_service_history_jobs (user_id, vrm, created_at desc);

alter table public.retail_service_history_jobs enable row level security;

drop policy if exists "Users can view own service history jobs" on public.retail_service_history_jobs;
create policy "Users can view own service history jobs"
  on public.retail_service_history_jobs
  for select
  to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.retail_service_history_jobs from anon, authenticated;
grant select on table public.retail_service_history_jobs to authenticated;
grant all on table public.retail_service_history_jobs to service_role;

-- 4. Granular Per-Endpoint Operational Supplier Call & Cost Ledger
--    Logs every One Auto API request, HTTP code, outcome, chargeability, and
--    PrePay / Business / Enterprise unit cost for accurate B2C margin tracking.
create table if not exists public.retail_supplier_call_logs (
  id bigint generated always as identity primary key,
  report_request_id text not null,
  user_id uuid references auth.users (id) on delete set null,
  vrm text not null,
  stream_key text not null,
  provider text not null,
  endpoint text not null,
  http_status integer not null default 0,
  outcome_status text not null
    check (outcome_status in (
      'verified_clear',
      'verified_adverse',
      'partial',
      'pending',
      'unavailable',
      'unsupported_ev',
      'supplier_timeout',
      'invalid_response',
      'not_performed'
    )),
  cached boolean not null default false,
  chargeable boolean not null default false,
  est_cost_prepay_pence integer not null default 0 check (est_cost_prepay_pence >= 0),
  est_cost_business_pence integer not null default 0 check (est_cost_business_pence >= 0),
  est_cost_enterprise_pence integer not null default 0 check (est_cost_enterprise_pence >= 0),
  latency_ms integer not null default 0 check (latency_ms >= 0),
  error_summary text,
  created_at timestamptz not null default now()
);

create index if not exists idx_retail_supplier_call_logs_vrm_created
  on public.retail_supplier_call_logs (vrm, created_at desc);

create index if not exists idx_retail_supplier_call_logs_stream_created
  on public.retail_supplier_call_logs (stream_key, created_at desc);

create index if not exists idx_retail_supplier_call_logs_request
  on public.retail_supplier_call_logs (report_request_id);

alter table public.retail_supplier_call_logs enable row level security;
revoke all on table public.retail_supplier_call_logs from anon, authenticated;
grant all on table public.retail_supplier_call_logs to service_role;
