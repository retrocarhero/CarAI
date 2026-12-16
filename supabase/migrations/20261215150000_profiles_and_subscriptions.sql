-- Profiles & Automated Subscription Entitlements (Stripe Web + Google Play Android)
-- Strictly enforced via RLS: users can read their own plan_tier, but ONLY service_role
-- webhooks (stripe-webhook / verify-play-purchase) can modify plan_tier or credits.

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
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_stripe_customer_id
  on public.profiles (stripe_customer_id)
  where stripe_customer_id is not null;

create index if not exists idx_profiles_plan_tier
  on public.profiles (plan_tier);

alter table public.profiles enable row level security;

-- Authenticated users can read ONLY their own profile row
drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
  on public.profiles
  for select
  to authenticated
  using ((select auth.uid()) = id);

-- Explicitly block client-side mutations so users cannot self-upgrade plan_tier
revoke insert, update, delete on table public.profiles from anon, authenticated;
grant select on table public.profiles to authenticated;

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

-- Backfill existing auth.users who signed up before this migration ran
insert into public.profiles (id, email, plan_tier)
select id, email, 'free'
from auth.users
on conflict (id) do nothing;

-- Idempotency audit table for Stripe & Google Play billing events (service_role only)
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
