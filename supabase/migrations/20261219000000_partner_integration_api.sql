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
