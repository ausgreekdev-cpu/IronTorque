-- IronTorque Ops v5 — Google Play reviewer demo seed.
--
-- Before applying:
--   1. Create the reviewer Auth user (Supabase Dashboard → Authentication →
--      Users → Add user, email e.g. review@irontorque.example, "Auto Confirm").
--   2. Replace the placeholder user UUID below (11111111-…-999999999999 is
--      intentionally NOT a real user) with that user's UUID, or update the
--      org_members row manually after seeding.
--   3. Apply with `supabase db reset` (local) or paste into the SQL editor.
-- The membership insert is skipped if the Auth user does not exist yet, so
-- the org/job/subscription data always seeds cleanly.
--
-- Demo client-portal token (dev/staging only — rotate before production):
--   raw token: demo-portal-token   (only its sha256 hash is stored)

create extension if not exists "pgcrypto";

-- Demo organisation -----------------------------------------------------------
insert into public.organizations (id, name, slug, abn, status)
values (
  '11111111-1111-4111-8111-111111111111',
  'Demo Haulage Pty Ltd',
  'demo-haulage',
  '12 345 678 901',
  'active'
)
on conflict (id) do nothing;

-- Active manual subscription (Play reviewer demo account requirement).
insert into public.org_subscriptions (
  org_id, provider, status, plan_tier, seat_limit, current_period_end
)
values (
  '11111111-1111-4111-8111-111111111111',
  'manual',
  'active',
  'fleet',
  25,
  now() + interval '30 days'
)
on conflict (org_id) do update
  set status = excluded.status,
      plan_tier = excluded.plan_tier,
      seat_limit = excluded.seat_limit,
      current_period_end = excluded.current_period_end,
      provider = excluded.provider,
      updated_at = now();

-- Demo asset + diesel job ------------------------------------------------------
insert into public.assets (
  id, org_id, label, vin_or_serial, kind, depot
)
values (
  '22222222-2222-4222-8222-222222222222',
  '11111111-1111-4111-8111-111111111111',
  'Demo Prime Mover — Kenworth T610',
  'DEMO0000000000001',
  'prime_mover',
  'Brisbane depot'
)
on conflict (id) do nothing;

insert into public.jobs (
  id, org_id, title, status, asset_id, customer_name, description, scheduled_at
)
values (
  '33333333-3333-4333-8333-333333333333',
  '11111111-1111-4111-8111-111111111111',
  'Diesel injector service and roadworthy inspection',
  'in_progress',
  '22222222-2222-4222-8222-222222222222',
  'Demo Haulage Pty Ltd',
  'Play reviewer demo job: injector service, filters, and annual inspection.',
  now() + interval '1 day'
)
on conflict (id) do nothing;

insert into public.quotes (id, org_id, job_id, status, total_cents)
values (
  '44444444-4444-4444-8444-444444444444',
  '11111111-1111-4111-8111-111111111111',
  '33333333-3333-4333-8333-333333333333',
  'accepted',
  185000
)
on conflict (id) do nothing;

insert into public.invoices (id, org_id, job_id, status, total_cents)
values (
  '55555555-5555-4555-8555-555555555555',
  '11111111-1111-4111-8111-111111111111',
  '33333333-3333-4333-8333-333333333333',
  'issued',
  185000
)
on conflict (id) do nothing;

-- Demo portal token (sha256 of "demo-portal-token") ---------------------------
insert into public.client_portal_tokens (org_id, job_id, token_hash, expires_at)
values (
  '11111111-1111-4111-8111-111111111111',
  '33333333-3333-4333-8333-333333333333',
  encode(digest('demo-portal-token', 'sha256'), 'hex'),
  now() + interval '30 days'
)
on conflict (token_hash) do nothing;

-- Reviewer membership (owner + active org) — only when the Auth user exists.
do $$
declare
  v_reviewer_user_id uuid := '99999999-9999-4999-8999-999999999999'; -- REPLACE ME
  v_org_id uuid := '11111111-1111-4111-8111-111111111111';
begin
  if exists (select 1 from auth.users where id = v_reviewer_user_id) then
    update public.org_members
       set is_active_org = false
     where user_id = v_reviewer_user_id;

    insert into public.org_members (org_id, user_id, role, is_active_org)
    values (v_org_id, v_reviewer_user_id, 'owner', true)
    on conflict (org_id, user_id) do update
      set role = excluded.role, is_active_org = true;
  else
    raise notice 'Seed: reviewer auth user % not found — skipping org_members insert. Create the user, replace the UUID in seed.sql, and re-run.', v_reviewer_user_id;
  end if;
end;
$$;
