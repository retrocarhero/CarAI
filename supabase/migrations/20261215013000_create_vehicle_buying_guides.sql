-- Cache table for PlateIntel Paid AI Vehicle Buying Guides
-- Keyed by (registration, latest_mot_date) so guides auto-refresh after any new MOT test.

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

-- Security: Enable RLS and deny direct public/authenticated REST access so paid guides
-- can ONLY be read/written server-side by the vehicle-osint Edge Function (service_role)
-- after verifying paid user entitlement.
alter table public.vehicle_buying_guides enable row level security;

revoke all on table public.vehicle_buying_guides from anon, authenticated;
grant select, insert, update on table public.vehicle_buying_guides to service_role;

comment on table public.vehicle_buying_guides is
  'Server-side cache for PlateIntel premium AI vehicle buying guides keyed by (registration, latest_mot_date).';
