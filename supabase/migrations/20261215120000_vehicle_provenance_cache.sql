-- Official UK Provenance (Experian AutoCheck) & Auto Trader Valuation Cache
-- Accessed exclusively by the `vehicle-provenance` Edge Function via SUPABASE_SERVICE_ROLE_KEY.

create table if not exists public.vehicle_provenance_cache (
  vrm text primary key,
  provenance jsonb,
  valuation jsonb,
  valuation_mileage integer,
  has_critical_marker boolean not null default false,
  raw_provenance jsonb,
  raw_valuation jsonb,
  checked_at timestamptz not null default now()
);

create index if not exists idx_vehicle_provenance_cache_checked_at
  on public.vehicle_provenance_cache (checked_at desc);

-- Enable Row Level Security with no public SELECT/INSERT/UPDATE/DELETE policies
-- so free or anonymous clients cannot query paid provenance or valuation data directly.
alter table public.vehicle_provenance_cache enable row level security;

revoke all on table public.vehicle_provenance_cache from anon, authenticated;
