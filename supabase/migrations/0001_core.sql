-- RUMI POS core schema. Money = bigint baisa. Deny-by-default: RLS on every table,
-- clients get SELECT only (filtered by RLS); every write goes through SECURITY DEFINER RPCs.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- roles & helpers
create table public.app_users (
  user_id uuid primary key,                         -- auth.users.id
  role text not null check (role in ('owner','cashier','kitchen','backup')),
  display_name text not null,
  created_at timestamptz not null default now()
);

create or replace function public.app_role() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select role from public.app_users where user_id = auth.uid()
$$;

-- owner actions need a second factor (Supabase MFA → aal2 in the JWT)
create or replace function public.is_owner_mfa() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public.app_role() = 'owner' and (auth.jwt() ->> 'aal') = 'aal2', false)
$$;

create or replace function public.require_role(variadic roles text[]) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r text := public.app_role();
begin
  if r is null or not (r = any(roles)) then raise exception 'forbidden' using errcode = '42501'; end if;
  if r = 'owner' and not public.is_owner_mfa() then raise exception 'mfa required' using errcode = '42501'; end if;
  return r;
end $$;

-- ---------------------------------------------------------------- audit (append-only)
create table public.audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid default auth.uid(),
  actor_role text,
  staff_name text,
  action text not null,
  entity text not null,
  entity_id text,
  detail jsonb not null default '{}'
);
create or replace function public.audit_immutable() returns trigger language plpgsql as $$
begin raise exception 'audit_log is append-only'; end $$;
create trigger audit_no_update before update or delete or truncate on public.audit_log
  for each statement execute function public.audit_immutable();

create or replace function public.audit(p_action text, p_entity text, p_id text, p_staff text, p_detail jsonb default '{}')
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.audit_log(actor_role, staff_name, action, entity, entity_id, detail)
  values (public.app_role(), p_staff, p_action, p_entity, p_id, coalesce(p_detail, '{}'));
$$;

-- ---------------------------------------------------------------- configuration
create table public.settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());

create table public.menu_categories (
  id text primary key, name_en text not null, name_ar text not null default '', icon text not null default '',
  sort int not null default 0, active boolean not null default true, updated_at timestamptz not null default now()
);
create table public.modifier_groups (
  id text primary key, name_en text not null, name_ar text not null default '', hint_en text default '', hint_ar text default '',
  min int not null default 0 check (min between 0 and 20), max int not null default 1 check (max between 0 and 50),
  options jsonb not null default '[]', updated_at timestamptz not null default now()
);
create table public.menu_items (
  id text primary key, cat_id text not null references public.menu_categories(id),
  name_en text not null, name_ar text not null default '', desc_en text default '', desc_ar text default '',
  price bigint not null check (price >= 0), sold_out boolean not null default false, active boolean not null default true,
  mod_groups text[] not null default '{}', image text, sort int not null default 0, popular boolean not null default false,
  updated_at timestamptz not null default now()
);
create table public.staff (
  id text primary key, name text not null, role text not null check (role in ('admin','cashier')),
  pin_hash text not null, must_change boolean not null default true, active boolean not null default true,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- sales
create table public.shifts (
  id uuid primary key, status text not null check (status in ('open','closed')),
  opened_at timestamptz not null, opened_by text not null, float bigint not null check (float >= 0),
  closed_at timestamptz, closed_by text, counted bigint, expected_client bigint, expected_server bigint, diff bigint,
  device uuid default auth.uid(), received_at timestamptz not null default now()
);

create table public.orders (
  id uuid primary key, no int not null, day date not null,
  status text not null check (status in ('paid','void','refunded')),
  source text not null default 'pos' check (source in ('pos','online','import')),
  type text not null check (type in ('dine','takeaway','delivery','car')),
  table_no text, customer jsonb not null default '{}', lines jsonb not null,
  discount jsonb, subtotal bigint not null, discount_amt bigint not null, tax bigint not null, total bigint not null,
  vat_rate numeric not null default 0, vat_inclusive boolean not null default true,
  payments jsonb not null default '[]', tendered bigint not null default 0, change_amt bigint not null default 0,
  staff_id text, staff_name text, shift_id uuid,
  created_at timestamptz not null, paid_at timestamptz,
  kitchen_status text check (kitchen_status in ('new','preparing','ready','served')), kitchen_at jsonb not null default '{}',
  void_reason text, void_by text, void_at timestamptz,
  online_order_id uuid, import_batch uuid, import_ref text,
  device uuid default auth.uid(), received_at timestamptz not null default now(),
  check (subtotal >= 0 and discount_amt >= 0 and tax >= 0 and total >= 0)
);
create index orders_day on public.orders(day);
create unique index orders_import_ref on public.orders(import_ref) where import_ref is not null;

-- ---------------------------------------------------------------- purchasing
create table public.purchase_heads (
  id text primary key, name_en text not null, name_ar text not null default '', is_default boolean not null default false,
  active boolean not null default true, sort int not null default 0, updated_at timestamptz not null default now()
);
create table public.suppliers (
  id uuid primary key, name text not null, phone text, notes text, active boolean not null default true,
  updated_at timestamptz not null default now()
);
create table public.purchases (
  id uuid primary key, day date not null, head_id text not null references public.purchase_heads(id),
  supplier_id uuid references public.suppliers(id), description text not null default '', invoice_no text,
  amount bigint not null check (amount > 0),
  method text not null check (method in ('cash_drawer','cash_other','bank','card')),
  shift_id uuid, staff_name text, created_at timestamptz not null,
  status text not null default 'active' check (status in ('active','void')), void_reason text, void_by text, void_at timestamptz,
  device uuid default auth.uid(), received_at timestamptz not null default now()
);
create index purchases_day on public.purchases(day);

-- ---------------------------------------------------------------- online (QR) orders
create sequence public.online_order_code;
create table public.online_orders (
  id uuid primary key default gen_random_uuid(),
  code int not null default nextval('public.online_order_code'),
  created_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','accepted','rejected','completed')),
  lang text not null default 'ar', first_name text, last_name text, phone text, car_plate text, note text,
  lines jsonb not null, total bigint not null check (total > 0), consent boolean not null check (consent),
  pos_order_id uuid, decided_by text, decided_at timestamptz, reject_reason text, pii_erased_at timestamptz
);
create index online_orders_status on public.online_orders(status, created_at);

-- ---------------------------------------------------------------- ops
create table public.backup_runs (
  id bigserial primary key, at timestamptz not null default now(), ok boolean not null,
  rows_total int, bytes bigint, detail text
);
create table public.import_batches (
  id uuid primary key, source text not null, file_name text, rows_total int not null, imported int not null,
  duplicates int not null, rejected int not null, total bigint not null, created_at timestamptz not null default now(), staff_name text
);

-- ---------------------------------------------------------------- deny by default
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- read access (SELECT only; writes are RPC-only)
grant select on public.app_users, public.settings, public.menu_categories, public.modifier_groups, public.menu_items,
  public.staff, public.shifts, public.orders, public.purchase_heads, public.suppliers, public.purchases,
  public.online_orders, public.audit_log, public.backup_runs, public.import_batches to authenticated;

create policy self_read on public.app_users for select to authenticated using (user_id = auth.uid() or public.is_owner_mfa());
-- configuration: every signed-in app role can read
create policy cfg_read on public.settings for select to authenticated using (public.app_role() is not null);
create policy cat_read on public.menu_categories for select to authenticated using (public.app_role() is not null);
create policy mod_read on public.modifier_groups for select to authenticated using (public.app_role() is not null);
create policy item_read on public.menu_items for select to authenticated using (public.app_role() is not null);
create policy head_read on public.purchase_heads for select to authenticated using (public.app_role() in ('owner','cashier','backup'));
create policy sup_read on public.suppliers for select to authenticated using (public.app_role() in ('owner','cashier','backup'));
create policy staff_read on public.staff for select to authenticated using (public.app_role() in ('cashier','backup') or public.is_owner_mfa());
-- sales: devices see recent days; owner (MFA) and backup see all
create policy orders_read on public.orders for select to authenticated using (
  public.is_owner_mfa() or public.app_role() = 'backup'
  or (public.app_role() in ('cashier','kitchen') and day >= current_date - 2));
create policy shifts_read on public.shifts for select to authenticated using (
  public.is_owner_mfa() or public.app_role() = 'backup' or (public.app_role() = 'cashier' and opened_at > now() - interval '3 days'));
create policy purch_read on public.purchases for select to authenticated using (
  public.is_owner_mfa() or public.app_role() = 'backup' or (public.app_role() = 'cashier' and day >= current_date - 2));
create policy online_read on public.online_orders for select to authenticated using (
  public.is_owner_mfa() or public.app_role() = 'backup' or (public.app_role() = 'cashier' and created_at > now() - interval '1 day'));
create policy audit_read on public.audit_log for select to authenticated using (public.is_owner_mfa() or public.app_role() = 'backup');
create policy backup_read on public.backup_runs for select to authenticated using (public.is_owner_mfa() or public.app_role() = 'backup');
create policy import_read on public.import_batches for select to authenticated using (public.is_owner_mfa() or public.app_role() = 'backup');

-- public menu for the QR page (no personal or internal data)
create view public.public_menu with (security_barrier) as
  select i.id, i.cat_id, c.name_en as cat_en, c.name_ar as cat_ar, c.icon, c.sort as cat_sort,
         i.name_en, i.name_ar, i.desc_en, i.desc_ar, i.price, i.sold_out, i.mod_groups, i.image, i.sort, i.popular
  from public.menu_items i join public.menu_categories c on c.id = i.cat_id
  where i.active and c.active;
create view public.public_modifiers with (security_barrier) as
  select id, name_en, name_ar, hint_en, hint_ar, min, max, options from public.modifier_groups;
alter view public.public_menu owner to postgres;
alter view public.public_modifiers owner to postgres;
revoke all on public.public_menu, public.public_modifiers from public, anon, authenticated;
grant select on public.public_menu, public.public_modifiers to anon, authenticated;
