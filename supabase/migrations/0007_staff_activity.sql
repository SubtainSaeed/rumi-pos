-- 0007: Super admin + Kitchen staff roles on the server, and the staff activity log
-- (who added / changed / removed menu items, staff, settings ...). Activity rows land in the
-- append-only audit_log, de-duplicated by the device's id so retries are safe.

alter table public.staff drop constraint if exists staff_role_check;
alter table public.staff add constraint staff_role_check check (role in ('super','admin','cashier','kitchen'));

alter table public.audit_log add column if not exists client_id uuid;
create unique index if not exists audit_log_client_id on public.audit_log(client_id) where client_id is not null;

create or replace function public.activity_push(p jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare a jsonb; n int := 0; k int;
begin
  perform public.require_role('cashier');
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 200 then raise exception 'activity batch must be a list of at most 200'; end if;
  for a in select * from jsonb_array_elements(p) loop
    if coalesce(a->>'action','') not in ('add','change','remove','restore')
       or coalesce(a->>'entity','') not in ('item','category','modifier group','staff','settings','purchase head','supplier','backup')
       or length(coalesce(a->>'staff','')) not between 1 and 80
       or octet_length(a::text) > 16000 then
      raise exception 'invalid activity entry %', a->>'id';
    end if;
    insert into public.audit_log(actor_role, staff_name, action, entity, entity_id, detail, client_id)
    values (public.app_role(), a->>'staff', a->>'action', a->>'entity', null,
      jsonb_build_object('name', left(coalesce(a->>'name',''),200), 'changes', coalesce(a->'changes','[]'::jsonb),
                         'staff_id', a->>'staffId', 'device_at', a->'at', 'source', 'pos'),
      (a->>'id')::uuid)
    on conflict (client_id) where client_id is not null do nothing;
    get diagnostics k = row_count; n := n + k;
  end loop;
  return n;
end $$;
revoke all on function public.activity_push(jsonb) from public, anon;
grant execute on function public.activity_push(jsonb) to authenticated;
