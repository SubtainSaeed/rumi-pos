-- 0008: purchase receipt photos in a private storage bucket.
-- The till uploads <purchase id>.jpg (insert only: no update/delete policy, so nobody can replace or remove
-- a receipt from a device). Owner (with MFA), the laptop backup and the till can read them. Max 2 MB, JPEG only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 2097152, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists rumi_receipts_insert on storage.objects;
create policy rumi_receipts_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and public.app_role() = 'cashier'
              and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$');

drop policy if exists rumi_receipts_read on storage.objects;
create policy rumi_receipts_read on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and (public.is_owner_mfa() or public.app_role() in ('backup', 'cashier')));
