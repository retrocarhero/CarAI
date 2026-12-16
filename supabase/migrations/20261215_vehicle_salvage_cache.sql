-- Cache table for One Auto API SalvageGuide (/carguide/salvagecheck) lookups.
-- Keyed by normalized uppercase VRM (no spaces):
--   - salvage_found = true  -> cached permanently (historical auction lots never disappear)
--   - salvage_found = false -> cached for 30 days before re-checking

create table if not exists public.vehicle_salvage_cache (
  vrm text primary key,
  salvage_found boolean not null default false,
  records jsonb not null default '[]'::jsonb,
  raw_response jsonb,
  checked_at timestamptz not null default now(),
  constraint vehicle_salvage_cache_vrm_normalized_chk
    check (vrm = upper(regexp_replace(vrm, '\s+', '', 'g')) and length(vrm) >= 2)
);

-- Enable Row Level Security with NO public SELECT/INSERT/UPDATE/DELETE policies
-- so free users cannot query cached salvage records directly via the Supabase client.
-- Only server-side Edge Functions using SUPABASE_SERVICE_ROLE_KEY can read/write.
alter table public.vehicle_salvage_cache enable row level security;

revoke all on table public.vehicle_salvage_cache from anon, authenticated;
grant select, insert, update on table public.vehicle_salvage_cache to service_role;

comment on table public.vehicle_salvage_cache is
  'Server-side cache for One Auto API SalvageGuide UK salvage auction history & photos, keyed by normalized uppercase VRM.';
