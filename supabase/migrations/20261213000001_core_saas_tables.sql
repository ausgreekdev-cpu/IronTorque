-- IronTorque Ops v5 — migration 001: core SaaS tenancy tables + zero-join JWT auth hook.
-- Tenancy is enforced by RLS from JWT app_metadata claims (active_org_id / org_role)
-- injected by public.custom_access_token_hook — policies never join org_members.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- organizations
-- ---------------------------------------------------------------------------
create table public.organizations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  slug       text not null unique,
  abn        text,
  status     text not null default 'active'
             check (status in ('active', 'suspended', 'cancelled')),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- org_members
-- ---------------------------------------------------------------------------
create table public.org_members (
  org_id        uuid not null references public.organizations (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  role          text not null
                check (role in ('owner', 'dispatcher', 'mechanic', 'client_viewer')),
  is_active_org boolean not null default false,
  primary key (org_id, user_id)
);

create index idx_org_members_user_active
  on public.org_members (user_id, is_active_org);

-- Exactly one active org per user.
create unique index uq_org_members_one_active
  on public.org_members (user_id)
  where is_active_org;

-- ---------------------------------------------------------------------------
-- org_subscriptions (written only by billing webhooks via service_role)
-- ---------------------------------------------------------------------------
create table public.org_subscriptions (
  org_id               uuid primary key
                       references public.organizations (id) on delete cascade,
  provider             text not null
                       check (provider in ('stripe', 'google_play', 'manual')),
  status               text not null default 'inactive'
                       check (status in ('active', 'trialing', 'past_due', 'canceled', 'inactive')),
  plan_tier            text,
  seat_limit           int check (seat_limit is null or seat_limit >= 0),
  current_period_end   timestamptz,
  external_customer_id text,
  external_sub_id      text,
  updated_at           timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- org_integrations (Xero / ELD). Secrets live in Supabase Vault, never here.
-- ---------------------------------------------------------------------------
create table public.org_integrations (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references public.organizations (id) on delete cascade,
  provider            text not null
                      check (provider in ('xero', 'teltonika', 'samsara')),
  vault_secret_id     uuid,
  webhook_secret_hash text,
  config              jsonb not null default '{}'::jsonb,
  enabled             boolean not null default false,
  unique (org_id, provider)
);

-- ---------------------------------------------------------------------------
-- Claim helpers (zero-join: read only the verified JWT)
-- ---------------------------------------------------------------------------
create or replace function public.active_org_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select nullif(auth.jwt() -> 'app_metadata' ->> 'active_org_id', '')::uuid;
$$;

create or replace function public.org_role()
returns text
language sql
stable
set search_path = ''
as $$
  select nullif(auth.jwt() -> 'app_metadata' ->> 'org_role', '');
$$;

-- Membership probe used by organizations RLS. SECURITY DEFINER so policy
-- evaluation does not recurse into org_members RLS.
create or replace function public.is_org_member(target_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.org_members om
    where om.org_id = target_org_id
      and om.user_id = auth.uid()
  );
$$;

revoke all on function public.is_org_member(uuid) from public;
grant execute on function public.is_org_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Custom access token hook: inject active org + role into app_metadata.
-- Enable in Supabase Dashboard → Authentication → Hooks (see LAUNCH_CHECKLIST.md).
-- Claims refresh on the next token refresh after switch_active_org().
-- ---------------------------------------------------------------------------
create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (event ->> 'user_id')::uuid;
  v_org_id  uuid;
  v_role    text;
  v_claims  jsonb := coalesce(event -> 'claims', '{}'::jsonb);
  v_meta    jsonb := coalesce(event -> 'claims' -> 'app_metadata', '{}'::jsonb);
begin
  select om.org_id, om.role
    into v_org_id, v_role
    from public.org_members om
   where om.user_id = v_user_id
   order by om.is_active_org desc, om.org_id
   limit 1;

  if v_org_id is not null then
    v_meta := v_meta || jsonb_build_object(
      'active_org_id', v_org_id::text,
      'org_role', v_role
    );
    v_claims := v_claims || jsonb_build_object('app_metadata', v_meta);
    event := jsonb_set(event, '{claims}', v_claims, true);
  end if;

  return event;
end;
$$;

revoke all on function public.custom_access_token_hook(jsonb) from public;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;

comment on function public.custom_access_token_hook(jsonb) is
  'Injects active_org_id/org_role into JWT app_metadata. Enable via Dashboard → Authentication → Hooks.';

-- ---------------------------------------------------------------------------
-- switch_active_org: verify membership, flip is_active_org atomically.
-- SECURITY DEFINER: org_members writes are otherwise admin-only via RLS.
-- The caller must refresh its session token to pick up the new claims.
-- ---------------------------------------------------------------------------
create or replace function public.switch_active_org(target_org_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.org_members
     where org_id = target_org_id and user_id = auth.uid()
  ) then
    raise exception 'user is not a member of target organization'
      using errcode = '42501';
  end if;

  update public.org_members
     set is_active_org = false
   where user_id = auth.uid() and is_active_org;

  update public.org_members
     set is_active_org = true
   where org_id = target_org_id and user_id = auth.uid();

  return target_org_id;
end;
$$;

revoke all on function public.switch_active_org(uuid) from public;
grant execute on function public.switch_active_org(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- create_organization: bootstrap org + owner membership in one transaction.
-- SECURITY DEFINER because organizations RLS has no authenticated INSERT policy.
-- ---------------------------------------------------------------------------
create or replace function public.create_organization(
  p_name text,
  p_slug text,
  p_abn text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  insert into public.organizations (name, slug, abn)
  values (p_name, p_slug, p_abn)
  returning id into v_org_id;

  insert into public.org_members (org_id, user_id, role, is_active_org)
  values (v_org_id, auth.uid(), 'owner', false);

  -- Initial subscription placeholder; billing webhooks upgrade it.
  insert into public.org_subscriptions (org_id, provider, status)
  values (v_org_id, 'manual', 'inactive');

  perform public.switch_active_org(v_org_id);
  return v_org_id;
end;
$$;

revoke all on function public.create_organization(text, text, text) from public;
grant execute on function public.create_organization(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Vault helpers for integration secrets (Xero refresh tokens etc.).
-- Requires a Vault encryption key configured in the Supabase Dashboard.
-- Server-side only: granted to service_role, never to authenticated clients.
-- ---------------------------------------------------------------------------
create or replace function public.store_integration_secret(
  p_org_id uuid,
  p_provider text,
  p_secret_name text,
  p_secret text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  v_secret_id := vault.create_secret(
    p_secret,
    p_secret_name,
    'IronTorque integration secret for org ' || p_org_id::text || ' (' || p_provider || ')'
  );

  insert into public.org_integrations (org_id, provider, vault_secret_id, enabled)
  values (p_org_id, p_provider, v_secret_id, true)
  on conflict (org_id, provider)
  do update set vault_secret_id = excluded.vault_secret_id, enabled = true;

  return v_secret_id;
end;
$$;

revoke all on function public.store_integration_secret(uuid, text, text, text) from public;
grant execute on function public.store_integration_secret(uuid, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Row-level security: organizations / org_members / org_subscriptions / org_integrations
-- ---------------------------------------------------------------------------
alter table public.organizations     enable row level security;
alter table public.organizations     force  row level security;
alter table public.org_members       enable row level security;
alter table public.org_members       force  row level security;
alter table public.org_subscriptions enable row level security;
alter table public.org_subscriptions force  row level security;
alter table public.org_integrations  enable row level security;
alter table public.org_integrations  force  row level security;

-- organizations -------------------------------------------------------------
create policy "organizations: member select"
  on public.organizations for select to authenticated
  using (
    id = (select public.active_org_id())
    or (select public.is_org_member(id))
  );

create policy "organizations: owner update"
  on public.organizations for update to authenticated
  using (
    id = (select public.active_org_id())
    and (select public.org_role()) = 'owner'
  )
  with check (
    id = (select public.active_org_id())
    and (select public.org_role()) = 'owner'
  );
-- No INSERT/DELETE policies: creation goes through create_organization() (definer),
-- deletion is a service-role operation.

-- org_members ---------------------------------------------------------------
create policy "org_members: select own or active org"
  on public.org_members for select to authenticated
  using (
    user_id = (select auth.uid())
    or org_id = (select public.active_org_id())
  );

create policy "org_members: admin insert"
  on public.org_members for insert to authenticated
  with check (
    org_id = (select public.active_org_id())
    and (select public.org_role()) in ('owner', 'dispatcher')
  );

create policy "org_members: admin update"
  on public.org_members for update to authenticated
  using (
    org_id = (select public.active_org_id())
    and (select public.org_role()) in ('owner', 'dispatcher')
  )
  with check (
    org_id = (select public.active_org_id())
    and (select public.org_role()) in ('owner', 'dispatcher')
  );

create policy "org_members: admin or self delete"
  on public.org_members for delete to authenticated
  using (
    user_id = (select auth.uid())
    or (
      org_id = (select public.active_org_id())
      and (select public.org_role()) in ('owner', 'dispatcher')
    )
  );

-- org_subscriptions ---------------------------------------------------------
-- Read-only for the active org. Writes happen only in billing webhooks
-- (service_role bypasses RLS), so there are deliberately no write policies.
create policy "org_subscriptions: active org select"
  on public.org_subscriptions for select to authenticated
  using (org_id = (select public.active_org_id()));

-- org_integrations ----------------------------------------------------------
create policy "org_integrations: admin select"
  on public.org_integrations for select to authenticated
  using (
    org_id = (select public.active_org_id())
    and (select public.org_role()) in ('owner', 'dispatcher')
  );

create policy "org_integrations: admin insert"
  on public.org_integrations for insert to authenticated
  with check (
    org_id = (select public.active_org_id())
    and (select public.org_role()) in ('owner', 'dispatcher')
  );

create policy "org_integrations: admin update"
  on public.org_integrations for update to authenticated
  using (
    org_id = (select public.active_org_id())
    and (select public.org_role()) in ('owner', 'dispatcher')
  )
  with check (
    org_id = (select public.active_org_id())
    and (select public.org_role()) in ('owner', 'dispatcher')
  );

create policy "org_integrations: admin delete"
  on public.org_integrations for delete to authenticated
  using (
    org_id = (select public.active_org_id())
    and (select public.org_role()) in ('owner', 'dispatcher')
  );
