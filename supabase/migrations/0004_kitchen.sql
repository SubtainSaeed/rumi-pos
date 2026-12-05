-- Kitchen tickets: the non-financial copy of an order the kitchen screen needs (no prices, no payments).
-- Lets a separate kitchen device follow orders, including accepted QR orders that are paid later at the car.
create table public.kitchen_tickets (
  id uuid primary key,                 -- = POS order id
  no int not null,
  source text not null default 'pos' check (source in ('pos','online')),
  label text not null default '',      -- "Takeaway", "Dine-in T4", or "Ahmed · 12345 AB" for car orders
  lines jsonb not null,                -- [{qty, name, mods:[name], note}]
  status text not null default 'new' check (status in ('new','preparing','ready','served')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index kitchen_tickets_open on public.kitchen_tickets(status, created_at);
alter table public.kitchen_tickets enable row level security;
revoke all on public.kitchen_tickets from public, anon, authenticated;
grant select on public.kitchen_tickets to authenticated;
create policy kt_read on public.kitchen_tickets for select to authenticated
  using (public.app_role() in ('cashier','kitchen') or public.is_owner_mfa());

-- till pushes/refreshes tickets; status is only moved forward here (the kitchen may be ahead of the till)
create or replace function public.kitchen_upsert(p jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare t jsonb; ord constant text[] := array['new','preparing','ready','served'];
begin
  perform public.require_role('cashier','owner');
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 100 then raise exception 'bad batch'; end if;
  for t in select * from jsonb_array_elements(p) loop
    if not (t->>'status' = any(ord)) then raise exception 'bad status'; end if;
    insert into public.kitchen_tickets(id,no,source,label,lines,status)
    values ((t->>'id')::uuid,(t->>'no')::int,coalesce(t->>'source','pos'),left(coalesce(t->>'label',''),60),t->'lines',t->>'status')
    on conflict (id) do update set no = excluded.no, label = excluded.label, lines = excluded.lines, updated_at = now(),
      status = case when array_position(ord, excluded.status) > array_position(ord, public.kitchen_tickets.status)
                    then excluded.status else public.kitchen_tickets.status end;
  end loop;
  delete from public.kitchen_tickets where created_at < now() - interval '2 days';
end $$;

create or replace function public.kitchen_set(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.require_role('kitchen','cashier','owner');
  if p_status not in ('new','preparing','ready','served') then raise exception 'bad status'; end if;
  update public.kitchen_tickets set status = p_status, updated_at = now() where id = p_id;
end $$;

-- the till links an accepted QR order to its POS order and closes it once paid
create or replace function public.complete_online_order(p_id uuid, p_pos_order uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.require_role('cashier','owner');
  update public.online_orders set status = 'completed', pos_order_id = p_pos_order where id = p_id and status = 'accepted';
end $$;

revoke all on function public.kitchen_upsert(jsonb), public.kitchen_set(uuid,text), public.complete_online_order(uuid,uuid) from public, anon;
grant execute on function public.kitchen_upsert(jsonb), public.kitchen_set(uuid,text), public.complete_online_order(uuid,uuid) to authenticated;
alter table public.staff drop constraint staff_role_check, add constraint staff_role_check check (role in ('admin','cashier','kitchen'));
