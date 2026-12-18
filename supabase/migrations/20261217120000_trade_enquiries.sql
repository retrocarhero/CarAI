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
