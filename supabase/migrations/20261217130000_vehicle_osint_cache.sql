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
