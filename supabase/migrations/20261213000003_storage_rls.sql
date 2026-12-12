-- IronTorque Ops v5 — migration 003: private storage buckets + tenant path RLS.
-- Path convention: {org_id}/{job_id}/{filename}
-- (storage.foldername(name))[1] must equal the JWT active_org_id.

insert into storage.buckets (id, name, public)
values
  ('inspection-photos', 'inspection-photos', false),
  ('signatures',        'signatures',        false),
  ('job-docs',          'job-docs',          false)
on conflict (id) do nothing;

-- SELECT ---------------------------------------------------------------------
create policy "tenant objects: select"
  on storage.objects for select to authenticated
  using (
    bucket_id in ('inspection-photos', 'signatures', 'job-docs')
    and (storage.foldername(name))[1] = (select public.active_org_id())::text
  );

-- INSERT ---------------------------------------------------------------------
create policy "tenant objects: insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id in ('inspection-photos', 'signatures', 'job-docs')
    and (storage.foldername(name))[1] = (select public.active_org_id())::text
  );

-- UPDATE ---------------------------------------------------------------------
create policy "tenant objects: update"
  on storage.objects for update to authenticated
  using (
    bucket_id in ('inspection-photos', 'signatures', 'job-docs')
    and (storage.foldername(name))[1] = (select public.active_org_id())::text
  )
  with check (
    bucket_id in ('inspection-photos', 'signatures', 'job-docs')
    and (storage.foldername(name))[1] = (select public.active_org_id())::text
  );

-- DELETE ---------------------------------------------------------------------
create policy "tenant objects: delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id in ('inspection-photos', 'signatures', 'job-docs')
    and (storage.foldername(name))[1] = (select public.active_org_id())::text
  );
