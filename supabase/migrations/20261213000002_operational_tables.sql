-- IronTorque Ops v5 — migration 002: operational tables, tombstoning,
-- server_updated_at trigger, strict org RLS, portal tokens, idempotent sync RPC.
-- Every operational table carries org_id + deleted_at (soft-delete tombstone)
-- + server_updated_at (pull-sync cursor), with (org_id, server_updated_at) index.

-- ---------------------------------------------------------------------------
-- assets (created before jobs: jobs.asset_id references it)
-- ---------------------------------------------------------------------------
create table public.assets (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organizations (id) on delete cascade,
  deleted_at       timestamptz,
  server_updated_at timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  label            text not null,
  vin_or_serial    text,
  kind             text,
  depot            text
);

-- ---------------------------------------------------------------------------
-- jobs
-- ---------------------------------------------------------------------------
create table public.jobs (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organizations (id) on delete cascade,
  deleted_at       timestamptz,
  server_updated_at timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  title            text not null,
  status           text not null default 'draft'
                   check (status in ('draft', 'scheduled', 'in_progress', 'on_hold', 'completed', 'cancelled')),
  asset_id         uuid references public.assets (id) on delete set null,
  customer_name    text,
  description      text,
  scheduled_at     timestamptz
);

-- ---------------------------------------------------------------------------
-- inspections (photo_paths are Storage object paths — never base64)
-- ---------------------------------------------------------------------------
create table public.inspections (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organizations (id) on delete cascade,
  deleted_at       timestamptz,
  server_updated_at timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  job_id           uuid not null references public.jobs (id) on delete cascade,
  asset_id         uuid references public.assets (id) on delete set null,
  result           text not null check (result in ('pass', 'fail', 'advisory')),
  notes            text,
  photo_paths      text[] not null default '{}'
);

-- ---------------------------------------------------------------------------
-- parts
-- ---------------------------------------------------------------------------
create table public.parts (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.organizations (id) on delete cascade,
  deleted_at        timestamptz,
  server_updated_at timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  job_id            uuid references public.jobs (id) on delete set null,
  sku               text not null,
  description       text,
  qty               numeric not null default 0,
  unit_price_cents  int check (unit_price_cents is null or unit_price_cents >= 0)
);

-- ---------------------------------------------------------------------------
-- timesheets
-- ---------------------------------------------------------------------------
create table public.timesheets (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organizations (id) on delete cascade,
  deleted_at       timestamptz,
  server_updated_at timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  job_id           uuid references public.jobs (id) on delete set null,
  started_at       timestamptz not null,
  ended_at         timestamptz,
  notes            text
);

-- ---------------------------------------------------------------------------
-- sync_logs
-- ---------------------------------------------------------------------------
create table public.sync_logs (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references public.organizations (id) on delete cascade,
  deleted_at          timestamptz,
  server_updated_at   timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  table_name          text not null,
  record_id           uuid not null,
  client_mutation_id  uuid not null,
  message             text
);

-- ---------------------------------------------------------------------------
-- quotes & invoices (client-portal read model)
-- ---------------------------------------------------------------------------
create table public.quotes (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organizations (id) on delete cascade,
  deleted_at       timestamptz,
  server_updated_at timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  job_id           uuid not null references public.jobs (id) on delete cascade,
  status           text not null default 'draft'
                   check (status in ('draft', 'sent', 'accepted', 'declined')),
  total_cents      int not null default 0 check (total_cents >= 0)
);

create table public.invoices (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organizations (id) on delete cascade,
  deleted_at       timestamptz,
  server_updated_at timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  job_id           uuid not null references public.jobs (id) on delete cascade,
  status           text not null default 'draft'
                   check (status in ('draft', 'issued', 'paid', 'overdue', 'void')),
  total_cents      int not null default 0 check (total_cents >= 0)
);

-- ---------------------------------------------------------------------------
-- client_portal_tokens (service-role only; raw token never stored, only sha256)
-- ---------------------------------------------------------------------------
create table public.client_portal_tokens (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  job_id      uuid not null references public.jobs (id) on delete cascade,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  revoked_at  timestamptz,
  created_at  timestamptz not null default now(),
  check (expires_at > created_at)
);

-- ---------------------------------------------------------------------------
-- sync_mutation_ids: idempotency ledger for apply_offline_mutations.
-- ---------------------------------------------------------------------------
create table public.sync_mutation_ids (
  org_id             uuid not null references public.organizations (id) on delete cascade,
  client_mutation_id uuid not null,
  table_name         text not null,
  record_id          uuid not null,
  applied_at         timestamptz not null default now(),
  primary key (org_id, client_mutation_id)
);

-- ---------------------------------------------------------------------------
-- server_updated_at auto-maintenance (pull-sync cursor)
-- ---------------------------------------------------------------------------
create or replace function public.set_server_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.server_updated_at := now();
  return new;
end;
$$;

create trigger trg_assets_server_updated_at
  before update on public.assets
  for each row execute function public.set_server_updated_at();

create trigger trg_jobs_server_updated_at
  before update on public.jobs
  for each row execute function public.set_server_updated_at();

create trigger trg_inspections_server_updated_at
  before update on public.inspections
  for each row execute function public.set_server_updated_at();

create trigger trg_parts_server_updated_at
  before update on public.parts
  for each row execute function public.set_server_updated_at();

create trigger trg_timesheets_server_updated_at
  before update on public.timesheets
  for each row execute function public.set_server_updated_at();

create trigger trg_sync_logs_server_updated_at
  before update on public.sync_logs
  for each row execute function public.set_server_updated_at();

create trigger trg_quotes_server_updated_at
  before update on public.quotes
  for each row execute function public.set_server_updated_at();

create trigger trg_invoices_server_updated_at
  before update on public.invoices
  for each row execute function public.set_server_updated_at();

-- ---------------------------------------------------------------------------
-- Composite sync indexes: (org_id, server_updated_at)
-- ---------------------------------------------------------------------------
create index idx_assets_org_sync      on public.assets (org_id, server_updated_at);
create index idx_jobs_org_sync        on public.jobs (org_id, server_updated_at);
create index idx_inspections_org_sync on public.inspections (org_id, server_updated_at);
create index idx_parts_org_sync       on public.parts (org_id, server_updated_at);
create index idx_timesheets_org_sync  on public.timesheets (org_id, server_updated_at);
create index idx_sync_logs_org_sync   on public.sync_logs (org_id, server_updated_at);
create index idx_quotes_org_sync      on public.quotes (org_id, server_updated_at);
create index idx_invoices_org_sync    on public.invoices (org_id, server_updated_at);

create index idx_client_portal_tokens_job on public.client_portal_tokens (job_id);

-- ---------------------------------------------------------------------------
-- Row-level security: force RLS everywhere; operational tables are scoped
-- purely by the active_org_id() JWT claim (zero joins, no org_members probing).
-- ---------------------------------------------------------------------------
alter table public.assets               enable row level security;
alter table public.assets               force  row level security;
alter table public.jobs                 enable row level security;
alter table public.jobs                 force  row level security;
alter table public.inspections          enable row level security;
alter table public.inspections          force  row level security;
alter table public.parts                enable row level security;
alter table public.parts                force  row level security;
alter table public.timesheets           enable row level security;
alter table public.timesheets           force  row level security;
alter table public.sync_logs            enable row level security;
alter table public.sync_logs            force  row level security;
alter table public.quotes               enable row level security;
alter table public.quotes               force  row level security;
alter table public.invoices             enable row level security;
alter table public.invoices             force  row level security;
alter table public.client_portal_tokens enable row level security;
alter table public.client_portal_tokens force  row level security;
alter table public.sync_mutation_ids    enable row level security;
alter table public.sync_mutation_ids    force  row level security;
-- client_portal_tokens & sync_mutation_ids intentionally have NO policies:
-- they are touched only by service_role endpoints and the definer RPC below.

create policy "assets: org isolation" on public.assets for select to authenticated
  using (org_id = (select public.active_org_id()));
create policy "assets: org isolation" on public.assets for insert to authenticated
  with check (org_id = (select public.active_org_id()));
create policy "assets: org isolation" on public.assets for update to authenticated
  using (org_id = (select public.active_org_id()))
  with check (org_id = (select public.active_org_id()));
create policy "assets: org isolation" on public.assets for delete to authenticated
  using (org_id = (select public.active_org_id()));

create policy "jobs: org isolation" on public.jobs for select to authenticated
  using (org_id = (select public.active_org_id()));
create policy "jobs: org isolation" on public.jobs for insert to authenticated
  with check (org_id = (select public.active_org_id()));
create policy "jobs: org isolation" on public.jobs for update to authenticated
  using (org_id = (select public.active_org_id()))
  with check (org_id = (select public.active_org_id()));
create policy "jobs: org isolation" on public.jobs for delete to authenticated
  using (org_id = (select public.active_org_id()));

create policy "inspections: org isolation" on public.inspections for select to authenticated
  using (org_id = (select public.active_org_id()));
create policy "inspections: org isolation" on public.inspections for insert to authenticated
  with check (org_id = (select public.active_org_id()));
create policy "inspections: org isolation" on public.inspections for update to authenticated
  using (org_id = (select public.active_org_id()))
  with check (org_id = (select public.active_org_id()));
create policy "inspections: org isolation" on public.inspections for delete to authenticated
  using (org_id = (select public.active_org_id()));

create policy "parts: org isolation" on public.parts for select to authenticated
  using (org_id = (select public.active_org_id()));
create policy "parts: org isolation" on public.parts for insert to authenticated
  with check (org_id = (select public.active_org_id()));
create policy "parts: org isolation" on public.parts for update to authenticated
  using (org_id = (select public.active_org_id()))
  with check (org_id = (select public.active_org_id()));
create policy "parts: org isolation" on public.parts for delete to authenticated
  using (org_id = (select public.active_org_id()));

create policy "timesheets: org isolation" on public.timesheets for select to authenticated
  using (org_id = (select public.active_org_id()));
create policy "timesheets: org isolation" on public.timesheets for insert to authenticated
  with check (org_id = (select public.active_org_id()));
create policy "timesheets: org isolation" on public.timesheets for update to authenticated
  using (org_id = (select public.active_org_id()))
  with check (org_id = (select public.active_org_id()));
create policy "timesheets: org isolation" on public.timesheets for delete to authenticated
  using (org_id = (select public.active_org_id()));

create policy "sync_logs: org isolation" on public.sync_logs for select to authenticated
  using (org_id = (select public.active_org_id()));
create policy "sync_logs: org isolation" on public.sync_logs for insert to authenticated
  with check (org_id = (select public.active_org_id()));
create policy "sync_logs: org isolation" on public.sync_logs for update to authenticated
  using (org_id = (select public.active_org_id()))
  with check (org_id = (select public.active_org_id()));
create policy "sync_logs: org isolation" on public.sync_logs for delete to authenticated
  using (org_id = (select public.active_org_id()));

create policy "quotes: org isolation" on public.quotes for select to authenticated
  using (org_id = (select public.active_org_id()));
create policy "quotes: org isolation" on public.quotes for insert to authenticated
  with check (org_id = (select public.active_org_id()));
create policy "quotes: org isolation" on public.quotes for update to authenticated
  using (org_id = (select public.active_org_id()))
  with check (org_id = (select public.active_org_id()));
create policy "quotes: org isolation" on public.quotes for delete to authenticated
  using (org_id = (select public.active_org_id()));

create policy "invoices: org isolation" on public.invoices for select to authenticated
  using (org_id = (select public.active_org_id()));
create policy "invoices: org isolation" on public.invoices for insert to authenticated
  with check (org_id = (select public.active_org_id()));
create policy "invoices: org isolation" on public.invoices for update to authenticated
  using (org_id = (select public.active_org_id()))
  with check (org_id = (select public.active_org_id()));
create policy "invoices: org isolation" on public.invoices for delete to authenticated
  using (org_id = (select public.active_org_id()));

-- ---------------------------------------------------------------------------
-- apply_offline_mutations(payload jsonb)
--   payload: { "org_id": uuid, "mutations": [
--     { "client_mutation_id": uuid, "table": "jobs",
--       "op": "upsert"|"delete", "record": { ...full row... } } ] }
-- Verifies payload org == JWT active org, forces org_id on every record,
-- deduplicates by (org_id, client_mutation_id), soft-deletes on op=delete.
-- SECURITY DEFINER because sync_mutation_ids has no client policies; the
-- table whitelist + forced org_id keep the definer surface safe.
-- ---------------------------------------------------------------------------
create or replace function public.apply_offline_mutations(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active    uuid := public.active_org_id();
  v_payload_org uuid := nullif(payload ->> 'org_id', '')::uuid;
  m           jsonb;
  v_table     text;
  v_op        text;
  v_cmid      uuid;
  v_rec       jsonb;
  v_rec_id    uuid;
  v_inserted  uuid;
  v_set_clause text;
  v_applied   int := 0;
  v_duplicates int := 0;
  c_tables    constant text[] := array[
    'jobs', 'assets', 'inspections', 'parts',
    'timesheets', 'sync_logs', 'quotes', 'invoices'
  ];
begin
  if v_active is null then
    raise exception 'no active organization in token' using errcode = '42501';
  end if;

  if v_payload_org is distinct from v_active then
    raise exception 'payload org_id does not match active organization'
      using errcode = '42501';
  end if;

  for m in
    select value
      from jsonb_array_elements(coalesce(payload -> 'mutations', '[]'::jsonb))
  loop
    v_table  := m ->> 'table';
    v_op     := coalesce(m ->> 'op', 'upsert');
    v_cmid   := nullif(m ->> 'client_mutation_id', '')::uuid;
    v_rec    := coalesce(m -> 'record', '{}'::jsonb);
    v_rec_id := nullif(v_rec ->> 'id', '')::uuid;

    if v_table is null or not (v_table = any (c_tables)) then
      raise exception 'table % is not syncable', v_table using errcode = '22023';
    end if;
    if v_cmid is null or v_rec_id is null then
      raise exception 'mutation requires client_mutation_id and record.id'
        using errcode = '22023';
    end if;

    -- Claim the mutation id first (same transaction: a failed apply rolls
    -- the claim back too, so a retry is safe). Replays land here.
    insert into public.sync_mutation_ids (org_id, client_mutation_id, table_name, record_id)
    values (v_active, v_cmid, v_table, v_rec_id)
    on conflict (org_id, client_mutation_id) do nothing
    returning client_mutation_id into v_inserted;

    if v_inserted is null then
      v_duplicates := v_duplicates + 1;
      continue;
    end if;

    -- Force tenant + server timestamps; clients can never spoof org_id.
    v_rec := v_rec || jsonb_build_object(
      'org_id', v_active::text,
      'id', v_rec_id::text,
      'server_updated_at', now()::text
    );
    if nullif(v_rec ->> 'created_at', '') is null then
      v_rec := v_rec || jsonb_build_object('created_at', now()::text);
    end if;
    if nullif(v_rec ->> 'updated_at', '') is null then
      v_rec := v_rec || jsonb_build_object('updated_at', now()::text);
    end if;

    if v_op = 'delete' then
      execute format(
        'update public.%I set deleted_at = coalesce($2::timestamptz, now()), server_updated_at = now() where id = $1 and org_id = $3',
        v_table
      )
      using v_rec_id, nullif(v_rec ->> 'deleted_at', '')::timestamptz, v_active;
    else
      select string_agg(format('%I = EXCLUDED.%I', key, key), ', ')
        into v_set_clause
        from jsonb_object_keys(v_rec) as key
       where key not in ('id', 'org_id', 'server_updated_at');

      execute format(
        'insert into public.%I select * from jsonb_populate_record(null::public.%I, $1) '
        || 'on conflict (id) do update set %s where %I.org_id = EXCLUDED.org_id',
        v_table, v_table, v_set_clause, v_table
      )
      using v_rec;
    end if;

    v_applied := v_applied + 1;
  end loop;

  return jsonb_build_object('applied', v_applied, 'duplicates', v_duplicates);
end;
$$;

revoke all on function public.apply_offline_mutations(jsonb) from public;
grant execute on function public.apply_offline_mutations(jsonb) to authenticated;
